import 'server-only';
import { randomBytes } from 'node:crypto';
import { sql, withMssqlPool } from '../mssqlPool';
import type { Catalog } from './engine';
import { CLOSED_AREAS, LINK_STEPS, type AgentLink, type LinkInput, type LinkMode, type LinkState, type LinkTarget } from './link-rules';
import { changeAgents, controlledAgentId } from './memory-store';
import { AgentControlsError } from './store';

const iso = (column: string) => `CONVERT(varchar(23), ${column}, 126) + 'Z'`;
const NOT_INSTALLED = 'Los enlaces entre agentes todavía no están instalados en este ambiente.';

function list(json: string | null): string[] {
  try {
    const value = JSON.parse(json ?? '[]');
    return Array.isArray(value) ? value.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

async function installed(pool: sql.ConnectionPool): Promise<boolean> {
  const r = await pool.request().query<{ id: number | null }>("SELECT OBJECT_ID(N'dbo.agent_link', N'U') AS id");
  return Boolean(r.recordset[0]?.id);
}

interface Row {
  id_link: number; from_code: string; from_name: string; to_code: string; to_name: string; areas_json: string; companies_json: string; mode: LinkMode;
  max_per_day: number; max_steps: number; reason: string; ends_at: string; created_by: string; secret: string; answered: number; refused: number;
}

async function rows(pool: sql.ConnectionPool, idAgent: number): Promise<Row[]> {
  // The receiver counts: it sees every request, also the ones that never came from a known agent.
  const r = await pool.request().input('agent', sql.Int, idAgent).query(`
    SELECT l.id_link, f.code AS from_code, f.display_name AS from_name, t.code AS to_code, t.display_name AS to_name, l.areas_json, l.companies_json, l.mode,
           l.max_per_day, l.max_steps, l.reason, ${iso('l.ends_at')} AS ends_at, l.created_by, l.secret, COALESCE(c.answered, 0) AS answered, COALESCE(c.refused, 0) AS refused
    FROM dbo.agent_link l JOIN dbo.agent f ON f.id_agent = l.id_from JOIN dbo.agent t ON t.id_agent = l.id_to
    OUTER APPLY (SELECT SUM(x.answered) AS answered, SUM(x.refused) AS refused FROM dbo.agent_link_call x
                 WHERE x.id_link = l.id_link AND x.id_agent = l.id_to AND x.day >= DATEADD(day, -30, SYSUTCDATETIME())) c
    WHERE l.is_active = 1 AND (l.id_from = @agent OR l.id_to = @agent) ORDER BY l.id_link DESC;`);
  return r.recordset as Row[];
}

/** For the screen. The secret of a link never leaves the server this way. */
export async function readLinks(idAgent: number): Promise<LinkState | null> {
  return withMssqlPool(async (pool) => {
    if (!(await installed(pool))) return null;
    const links = (await rows(pool, idAgent)).map((x): AgentLink => ({
      id: x.id_link, from: x.from_code, fromName: x.from_name, to: x.to_code, toName: x.to_name, areas: list(x.areas_json), companies: list(x.companies_json),
      mode: x.mode, maxPerDay: x.max_per_day, reason: x.reason, endsAt: x.ends_at, createdBy: x.created_by, answered: x.answered, refused: x.refused,
    }));
    const r = await pool.request().query<{ code: string; name: string; catalog_json: string | null }>(
      'SELECT a.code, a.display_name AS name, c.catalog_json FROM dbo.agent_control c JOIN dbo.agent a ON a.id_agent = c.id_agent WHERE a.is_active = 1 ORDER BY a.display_name;'
    );
    const targets = r.recordset.flatMap((x): LinkTarget[] => {
      try {
        const catalog = JSON.parse(x.catalog_json ?? '') as Catalog;
        const areas = catalog.groups.filter((g) => !CLOSED_AREAS.includes(g.id) && catalog.tools.some((t) => t.group === g.id)).map(({ id, label }) => ({ id, label }));
        return areas.length ? [{ code: x.code, name: x.name, areas, companies: catalog.companies }] : [];
      } catch {
        return [];
      }
    });
    return { links, targets };
  });
}

/** For the signed document of one agent, with the secret of its own links. */
export async function linksFor(idAgent: number, code: string) {
  return withMssqlPool(async (pool) => {
    if (!(await installed(pool))) return null;
    const all = (await rows(pool, idAgent)).map((x) => ({
      id: x.id_link, from: x.from_code, to: x.to_code, areas: list(x.areas_json), companies: list(x.companies_json), mode: x.mode,
      max_per_day: x.max_per_day, max_steps: x.max_steps, ends_at: x.ends_at, secret: x.secret,
    }));
    return { out: all.filter((x) => x.from === code), in: all.filter((x) => x.to === code) };
  });
}

export async function createLink(idFrom: number, link: LinkInput, actor: string): Promise<void> {
  if (!(await withMssqlPool(installed))) throw new AgentControlsError(NOT_INSTALLED, 503);
  await changeAgents(actor, 'link-added', async (request) => {
    const idTo = await controlledAgentId(request, link.to);
    await request().input('from', sql.Int, idFrom).input('to', sql.Int, idTo).input('areas', sql.NVarChar(1000), JSON.stringify(link.areas))
      .input('companies', sql.NVarChar(1000), JSON.stringify(link.companies)).input('mode', sql.VarChar(6), link.mode).input('perDay', sql.Int, link.maxPerDay)
      .input('steps', sql.Int, LINK_STEPS).input('reason', sql.NVarChar(300), link.reason).input('secret', sql.Char(64), randomBytes(32).toString('hex'))
      .input('ends', sql.VarChar(23), link.endsAt.slice(0, 23)).query(`
        INSERT INTO dbo.agent_link (id_from, id_to, areas_json, companies_json, mode, max_per_day, max_steps, reason, secret, ends_at, created_by)
        VALUES (@from, @to, @areas, @companies, @mode, @perDay, @steps, @reason, @secret, CONVERT(datetime2(3), @ends, 126), @actor);`);
    return { agents: [idFrom, idTo], before: null, after: { ...link } };
  });
}

/** Either side can close a link. */
export async function endLink(idAgent: number, id: number, actor: string): Promise<void> {
  if (!(await withMssqlPool(installed))) throw new AgentControlsError(NOT_INSTALLED, 503);
  await changeAgents(actor, 'link-ended', async (request) => {
    const r = await request().input('link', sql.Int, id).input('agent', sql.Int, idAgent).query<{ id_from: number; id_to: number; areas_json: string }>(`
      UPDATE dbo.agent_link SET is_active = 0, ended_by = @actor, ended_at = SYSUTCDATETIME() OUTPUT deleted.id_from, deleted.id_to, deleted.areas_json
      WHERE id_link = @link AND is_active = 1 AND (id_from = @agent OR id_to = @agent);`);
    const link = r.recordset[0];
    if (!link) throw new AgentControlsError('Ese enlace ya no está activo.', 409);
    return { agents: [link.id_from, link.id_to], before: { link: id, areas: list(link.areas_json) }, after: null };
  });
}

export async function saveLinkCalls(idAgent: number, calls: Array<{ day: string; link: number; answered: number; refused: number }>): Promise<void> {
  if (!calls.length) return;
  await withMssqlPool(async (pool) => {
    if (!(await installed(pool))) return;
    for (const c of calls.slice(0, 50)) {
      await pool.request().input('agent', sql.Int, idAgent).input('link', sql.Int, c.link).input('day', sql.VarChar(10), c.day)
        .input('answered', sql.Int, c.answered).input('refused', sql.Int, c.refused).query(`
          UPDATE dbo.agent_link_call SET answered = @answered, refused = @refused WHERE id_link = @link AND id_agent = @agent AND day = @day;
          IF @@ROWCOUNT = 0 INSERT INTO dbo.agent_link_call (id_link, id_agent, day, answered, refused)
            SELECT @link, @agent, @day, @answered, @refused FROM dbo.agent_link WHERE id_link = @link AND (id_from = @agent OR id_to = @agent);`);
    }
  });
}
