import 'server-only';
import { sql, withMssqlPool } from '../mssqlPool';
import type { Access } from './engine';
import type { DirectoryItem, GrantInput, GrantState } from './grant-rules';
import { changeAgents } from './memory-store';
import { AgentControlsError } from './store';

const iso = (column: string) => `CONVERT(varchar(23), ${column}, 126) + 'Z'`;

async function installed(pool: sql.ConnectionPool): Promise<boolean> {
  const r = await pool.request().query<{ id: number | null }>("SELECT OBJECT_ID(N'dbo.agent_resource_grant', N'U') AS id");
  return Boolean(r.recordset[0]?.id);
}

interface GrantRow {
  id_grant: number; kind: string; company: string; code: string; label: string; external_id: string; is_sensitive: boolean; folder: string; access: Access;
  reason: string; ends_at: string | null; created_by: string;
}

async function rows(pool: sql.ConnectionPool, idAgent: number): Promise<GrantRow[]> {
  const r = await pool.request().input('agent', sql.Int, idAgent).query(`
    SELECT g.id_grant, d.kind, d.company, d.code, d.label, d.external_id, d.is_sensitive, g.folder, g.access, g.reason, ${iso('g.ends_at')} AS ends_at, g.created_by
    FROM dbo.agent_resource_grant g JOIN dbo.agent_resource_directory d ON d.id_resource = g.id_resource
    WHERE g.id_agent = @agent AND g.is_active = 1 ORDER BY g.id_grant;`);
  return r.recordset as GrantRow[];
}

export async function readGrants(idAgent: number): Promise<GrantState | null> {
  return withMssqlPool(async (pool) => {
    if (!(await installed(pool))) return null;
    const directory = await pool.request().query('SELECT id_resource AS id, kind, company, code, label, is_sensitive FROM dbo.agent_resource_directory ORDER BY company, label;');
    return {
      directory: directory.recordset.map((d): DirectoryItem => ({ id: d.id, kind: d.kind, company: d.company, code: d.code, label: d.label, sensitive: Boolean(d.is_sensitive) })),
      grants: (await rows(pool, idAgent)).map((g) => ({
        id: g.id_grant, kind: g.kind, company: g.company, code: g.code, label: g.label, sensitive: Boolean(g.is_sensitive), folder: g.folder, access: g.access,
        reason: g.reason, endsAt: g.ends_at, createdBy: g.created_by,
      })),
    };
  });
}

/** For the signed document. */
export async function signedGrants(idAgent: number) {
  return withMssqlPool(async (pool) => {
    if (!(await installed(pool))) return null;
    return (await rows(pool, idAgent)).map((g) => ({
      id: g.id_grant, kind: g.kind, company: g.company, resource: g.code, site_id: g.external_id, folder: g.folder, access: g.access, ends_at: g.ends_at,
    }));
  });
}

export async function createGrant(idAgent: number, grant: GrantInput, actor: string): Promise<void> {
  await changeAgents(actor, 'grant-added', async (request) => {
    let resource = grant.resource.id;
    if (!resource) {
      const { kind, company, code, label, sensitive } = grant.resource;
      const r = await request().input('kind', sql.VarChar(20), kind).input('company', sql.NVarChar(60), company).input('code', sql.NVarChar(120), code)
        .input('label', sql.NVarChar(200), label).input('sensitive', sql.Bit, sensitive).query<{ id: number }>(`
          INSERT INTO dbo.agent_resource_directory (kind, company, code, label, external_id, is_sensitive)
            SELECT @kind, @company, @code, @label, @code, @sensitive WHERE NOT EXISTS (SELECT 1 FROM dbo.agent_resource_directory WHERE kind = @kind AND company = @company AND code = @code);
          SELECT id_resource AS id FROM dbo.agent_resource_directory WHERE kind = @kind AND company = @company AND code = @code;`);
      resource = r.recordset[0].id;
    }
    await request().input('agent', sql.Int, idAgent).input('resource', sql.Int, resource).input('folder', sql.NVarChar(400), grant.folder)
      .input('access', sql.VarChar(5), grant.access).input('reason', sql.NVarChar(300), grant.reason).input('ends', sql.VarChar(23), grant.endsAt ? grant.endsAt.slice(0, 23) : null)
      .query(`INSERT INTO dbo.agent_resource_grant (id_agent, id_resource, folder, access, reason, ends_at, created_by)
              VALUES (@agent, @resource, @folder, @access, @reason, CONVERT(datetime2(3), @ends, 126), @actor);`);
    const { company, label, sensitive } = grant.resource;
    return { agents: [idAgent], before: null, after: { company, label, sensitive, folder: grant.folder, access: grant.access, reason: grant.reason, endsAt: grant.endsAt } };
  });
}

export async function endGrant(idAgent: number, id: number, actor: string): Promise<void> {
  await changeAgents(actor, 'grant-ended', async (request) => {
    const r = await request().input('grant', sql.Int, id).input('agent', sql.Int, idAgent).query<{ company: string; label: string; folder: string }>(`
      UPDATE g SET is_active = 0, ended_by = @actor, ended_at = SYSUTCDATETIME() OUTPUT d.company, d.label, deleted.folder
      FROM dbo.agent_resource_grant g JOIN dbo.agent_resource_directory d ON d.id_resource = g.id_resource
      WHERE g.id_grant = @grant AND g.id_agent = @agent AND g.is_active = 1;`);
    if (!r.recordset[0]) throw new AgentControlsError('Ese permiso ya no está activo.', 409);
    return { agents: [idAgent], before: r.recordset[0], after: null };
  });
}
