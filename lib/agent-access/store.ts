import 'server-only';
import { createHmac } from 'node:crypto';
import { sql, withMssqlPool } from '../mssqlPool';
import { instanceCompanies } from './companies';
import type { AccessProfile, AccessRule } from './engine';
import { companyCode, type RuleForm } from './rules';

/** Access of every agent in the database. Each change and its history line go in one transaction; the revision is the last line. */

export class AccessError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface AccessAgent extends AccessProfile {
  id: number;
  name: string;
  avatarUrl: string | null;
  area: string | null;
  runtime: string;
  mode: 'observe' | 'enforce';
  enabled: boolean;
  lastSeenAt: string | null;
  /** What the photo of today's access does not cover. Null: there is no photo. Empty: it is complete. */
  missing: string[] | null;
  proposedOwner: string | null;
  proposedOwnerSource: string | null;
}

export type StoredAccessRule = AccessRule & { reason: string; created_by: string; created_at: string };

export interface AccessProposal {
  id: number;
  agent: string;
  fn: string;
  company: string;
  detail: string;
  source: string;
}

const iso = (column: string) => `CONVERT(varchar(23), ${column}, 126) + 'Z'`;

function parseList(value: unknown): string[] {
  try {
    const list = JSON.parse(String(value ?? '[]'));
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : ['No se pudo leer el detalle.'];
  } catch {
    return ['No se pudo leer el detalle.'];
  }
}

async function ready<T>(work: (pool: sql.ConnectionPool) => Promise<T>): Promise<T> {
  return withMssqlPool(async (pool) => {
    const found = await pool.request().query<{ id: number | null }>("SELECT OBJECT_ID(N'dbo.agent_access_rule', N'U') AS id");
    if (!found.recordset[0]?.id) throw new AccessError('Los permisos de todos los agentes todavía no están instalados en este ambiente.', 503);
    return work(pool);
  });
}

export async function listAccessAgents(only: number | null = null): Promise<AccessAgent[]> {
  return ready(async (pool) => {
    const r = await pool.request().input('only', sql.Int, only).query(`
      SELECT a.id_agent, a.code, a.display_name, a.avatar_url, LOWER(LTRIM(RTRIM(p.owner_email))) AS owner, x.area, COALESCE(x.runtime, 'unknown') AS runtime,
             COALESCE(x.mode, 'observe') AS mode, COALESCE(x.is_enabled, 1) AS is_enabled, x.template_code, ${iso('x.last_seen_at')} AS last_seen_at,
             x.imported_at, x.import_missing, LOWER(x.proposed_owner) AS proposed_owner, x.proposed_owner_source
      FROM dbo.agent a LEFT JOIN dbo.agent_profile p ON p.id_agent = a.id_agent LEFT JOIN dbo.agent_access_profile x ON x.id_agent = a.id_agent
      WHERE a.is_active = 1 AND (@only IS NULL OR a.id_agent = @only) ORDER BY a.display_name;
      SELECT ac.id_agent, c.company FROM dbo.agent_company ac JOIN dbo.company c ON c.id_company = ac.id_company WHERE @only IS NULL OR ac.id_agent = @only;
      SELECT DISTINCT a.id_agent, LOWER(LTRIM(RTRIM(u.email))) AS email FROM dbo.agent a
        JOIN dbo.subprocess_user_company s ON s.id_subprocess = a.id_subprocess JOIN dbo.company_user cu ON cu.id_company_user = s.id_company_user
        JOIN dbo.[user] u ON u.id = cu.id_user WHERE a.is_active = 1 AND u.isActive = 1 AND (@only IS NULL OR a.id_agent = @only);`);
    const [agents, companies, users] = r.recordsets as unknown as [Array<Record<string, never>>, Array<{ id_agent: number; company: string }>, Array<{ id_agent: number; email: string }>];
    const known = instanceCompanies();
    return agents.map((a: Record<string, unknown>) => ({
      id: a.id_agent as number, agent: a.code as string, name: a.display_name as string, avatarUrl: (a.avatar_url as string) ?? null, owner: (a.owner as string) || null,
      area: (a.area as string) ?? null, runtime: a.runtime as string, mode: a.mode as 'observe' | 'enforce', enabled: Boolean(a.is_enabled),
      template: (a.template_code as string) ?? null, lastSeenAt: (a.last_seen_at as string) ?? null,
      missing: a.imported_at ? parseList(a.import_missing) : null, proposedOwner: (a.proposed_owner as string) ?? null, proposedOwnerSource: (a.proposed_owner_source as string) ?? null,
      companies: [...new Set(companies.filter((c) => c.id_agent === a.id_agent).map((c) => companyCode(c.company, known)).filter((c): c is string => c !== null))],
      users: users.filter((u) => u.id_agent === a.id_agent).map((u) => u.email),
    }));
  });
}

export async function listAccessRules(): Promise<StoredAccessRule[]> {
  return ready(async (pool) => {
    const r = await pool.request().query(`
      SELECT id_rule AS id, scope, scope_key AS [key], person, target_kind, target, company, effect, reason, ${iso('ends_at')} AS ends_at, created_by, ${iso('created_at')} AS created_at
      FROM dbo.agent_access_rule WHERE is_active = 1 ORDER BY id_rule;`);
    return r.recordset as StoredAccessRule[];
  });
}

export async function listAccessExtras() {
  return ready(async (pool) => {
    const r = await pool.request().query(`
      SELECT p.id_proposal AS id, a.code AS agent, p.function_code AS fn, p.company, p.detail, p.source FROM dbo.agent_access_proposal p JOIN dbo.agent a ON a.id_agent = p.id_agent
      WHERE p.status = 'proposed' ORDER BY a.display_name, p.function_code;
      SELECT TOP 60 id_log AS id, action, before_json, after_json, changed_by, ${iso('changed_at')} AS changed_at FROM dbo.agent_access_log ORDER BY id_log DESC;`);
    const [proposals, log] = r.recordsets as unknown as [AccessProposal[], Array<{ id: number; action: string; before_json: string | null; after_json: string | null; changed_by: string; changed_at: string }>];
    const parse = (v: string | null) => (v ? (JSON.parse(v) as Record<string, unknown>) : null);
    return { proposals, history: log.map(({ before_json, after_json, ...x }) => ({ ...x, before: parse(before_json), after: parse(after_json) })) };
  });
}

type Work = (request: () => sql.Request) => Promise<{ before: unknown; after: unknown }>;

async function change(actor: string, action: string, work: Work): Promise<void> {
  await ready(async (pool) => {
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const request = () => new sql.Request(tx).input('actor', sql.NVarChar(255), actor.slice(0, 255));
      const { before, after } = await work(request);
      await request().input('action', sql.VarChar(20), action).input('before', sql.NVarChar(2000), before ? JSON.stringify(before).slice(0, 2000) : null)
        .input('after', sql.NVarChar(2000), after ? JSON.stringify(after).slice(0, 2000) : null)
        .query('INSERT INTO dbo.agent_access_log (action, before_json, after_json, changed_by) VALUES (@action, @before, @after, @actor);');
      await tx.commit();
    } catch (error) {
      await tx.rollback().catch(() => undefined);
      throw error;
    }
  });
}

function insertRule(request: sql.Request, rule: RuleForm) {
  return request
    .input('scope', sql.VarChar(8), rule.scope).input('key', sql.NVarChar(60), rule.key).input('person', sql.NVarChar(255), rule.person)
    .input('kind', sql.VarChar(8), rule.target_kind).input('target', sql.VarChar(60), rule.target).input('company', sql.VarChar(20), rule.company)
    .input('effect', sql.VarChar(7), rule.effect).input('reason', sql.NVarChar(300), rule.reason).input('ends', sql.VarChar(23), rule.ends_at ? rule.ends_at.slice(0, 23) : null)
    .query(`INSERT INTO dbo.agent_access_rule (scope, scope_key, person, target_kind, target, company, effect, reason, ends_at, created_by)
            VALUES (@scope, @key, @person, @kind, @target, @company, @effect, @reason, CONVERT(datetime2(3), @ends, 126), @actor);`);
}

export async function addAccessRule(rule: RuleForm, actor: string): Promise<void> {
  await change(actor, 'rule-added', async (request) => {
    await insertRule(request(), rule);
    return { before: null, after: rule };
  });
}

export async function endAccessRule(rule: StoredAccessRule, actor: string): Promise<void> {
  await change(actor, 'rule-ended', async (request) => {
    const r = await request().input('rule', sql.Int, rule.id).query('UPDATE dbo.agent_access_rule SET is_active = 0, ended_by = @actor, ended_at = SYSUTCDATETIME() WHERE id_rule = @rule AND is_active = 1;');
    if (r.rowsAffected[0] !== 1) throw new AccessError('Esa regla ya no está activa.', 409);
    return { before: rule, after: null };
  });
}

export interface ProfileForm {
  template: string | null;
  area: string | null;
  runtime: string;
}

export async function saveAccessProfile(agent: AccessAgent, form: ProfileForm, actor: string): Promise<void> {
  await change(actor, 'profile', async (request) => {
    await request().input('agent', sql.Int, agent.id).input('template', sql.VarChar(40), form.template).input('area', sql.NVarChar(60), form.area).input('runtime', sql.VarChar(12), form.runtime).query(`
      UPDATE dbo.agent_access_profile SET template_code = @template, area = @area, runtime = @runtime, updated_by = @actor, updated_at = SYSUTCDATETIME() WHERE id_agent = @agent;
      IF @@ROWCOUNT = 0 INSERT INTO dbo.agent_access_profile (id_agent, template_code, area, runtime, updated_by) VALUES (@agent, @template, @area, @runtime, @actor);`);
    return { before: { agent: agent.agent, template: agent.template, area: agent.area, runtime: agent.runtime }, after: { agent: agent.agent, ...form } };
  });
}

/** Writes the owner that an administrator confirmed. Only for an agent without one. */
export async function confirmOwner(agent: AccessAgent, actor: string): Promise<void> {
  await change(actor, 'owner', async (request) => {
    const r = await request().input('agent', sql.Int, agent.id).input('owner', sql.NVarChar(255), agent.proposedOwner).query(`
      UPDATE dbo.agent_profile SET owner_email = @owner, owner_name = COALESCE(owner_name, (SELECT TOP 1 LEFT(name, 160) FROM dbo.[user] WHERE LOWER(email) = @owner)), updated_by = @actor, updated_at = GETDATE()
        WHERE id_agent = @agent AND owner_email IS NULL;
      IF @@ROWCOUNT = 0 AND NOT EXISTS (SELECT 1 FROM dbo.agent_profile WHERE id_agent = @agent)
        INSERT INTO dbo.agent_profile (id_agent, owner_email, owner_name, updated_by, updated_at) VALUES (@agent, @owner, (SELECT TOP 1 LEFT(name, 160) FROM dbo.[user] WHERE LOWER(email) = @owner), @actor, GETDATE());
      SELECT COUNT(*) AS done FROM dbo.agent_profile WHERE id_agent = @agent AND LOWER(owner_email) = @owner;`);
    const last = (r.recordsets as unknown as Array<Array<{ done: number }>>).at(-1);
    if (last?.[0]?.done !== 1) throw new AccessError('Ese agente ya tiene otro dueño.', 409);
    return { before: null, after: { agent: agent.agent, owner: agent.proposedOwner } };
  });
}

/** Accepting creates a rule of that agent. Rejecting only closes the proposal. */
export async function decideProposal(proposal: AccessProposal, accept: boolean, actor: string): Promise<void> {
  await change(actor, accept ? 'proposal-accepted' : 'proposal-rejected', async (request) => {
    const r = await request().input('id', sql.Int, proposal.id).input('status', sql.VarChar(10), accept ? 'accepted' : 'rejected')
      .query("UPDATE dbo.agent_access_proposal SET status = @status, decided_by = @actor, decided_at = SYSUTCDATETIME() WHERE id_proposal = @id AND status = 'proposed';");
    if (r.rowsAffected[0] !== 1) throw new AccessError('Otra persona ya resolvió esa propuesta.', 409);
    if (accept) {
      await insertRule(request(), {
        scope: 'agent', key: proposal.agent, person: null, target_kind: 'function', target: proposal.fn, company: proposal.company, effect: 'allow', ends_at: null,
        reason: `Acceso que ya tenía: ${proposal.detail}`.slice(0, 300),
      });
    }
    return { before: null, after: { agent: proposal.agent, fn: proposal.fn, company: proposal.company } };
  });
}

/** The document that an agent reads with its own key: its profile and only the rules that can reach it. */
export async function signedAccess(idAgent: number, agentKey: string): Promise<{ payload: string; signature: string }> {
  const [agent] = await listAccessAgents(idAgent);
  if (!agent) throw new AccessError('Ese agente no está activo.', 404);
  const rules = (await listAccessRules())
    .filter((r) => r.scope === 'global' || (r.scope === 'company' && agent.companies.includes(r.key)) || (r.scope === 'template' && r.key === agent.template) || r.key === agent.agent || (r.scope === 'person' && r.key === '*'))
    .map(({ id, scope, key, person, target_kind, target, company, effect, ends_at }) => ({ id, scope, key, person, target_kind, target, company, effect, ends_at }));
  const revision = await ready(async (pool) => {
    const r = await pool.request().input('agent', sql.Int, idAgent).query<{ revision: number }>(`
      UPDATE dbo.agent_access_profile SET last_seen_at = SYSUTCDATETIME() WHERE id_agent = @agent AND (last_seen_at IS NULL OR last_seen_at < DATEADD(second, -30, SYSUTCDATETIME()));
      SELECT COALESCE(MAX(id_log), 0) AS revision FROM dbo.agent_access_log;`);
    return r.recordset[0].revision;
  });
  const payload = JSON.stringify({
    schema_version: 1, agent: agent.agent, revision, enabled: agent.enabled, mode: agent.mode,
    profile: { agent: agent.agent, owner: agent.owner, users: agent.users, companies: agent.companies, template: agent.template }, rules,
  });
  return { payload, signature: createHmac('sha256', agentKey).update(payload, 'utf8').digest('hex') };
}
