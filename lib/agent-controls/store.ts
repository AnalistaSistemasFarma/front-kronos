import 'server-only';
import { createHmac } from 'node:crypto';
import { sql, withMssqlPool } from '../mssqlPool';
import type { Catalog, Connection, ControlRule, RuleInput } from './engine';
import { describeAuthor, type ChangeAuthor } from './authors';
import { isConnection } from './report';

/** Agent controls in the database. Each change, its new revision and its history line go in one transaction. */

export class AgentControlsError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface AgentControlsRow {
  idAgent: number;
  code: string;
  name: string;
  revision: number;
  enabled: boolean;
  turnsPerDay: number;
  deciderEnabled: boolean;
  updatedBy: string;
  updatedAt: string;
  catalog: Catalog | null;
  usage: Record<string, unknown> | null;
  appliedRevision: number | null;
  appliedAt: string | null;
  lastSeenAt: string | null;
}

export type StoredRule = ControlRule & { reason: string; created_by: string; created_at: string };

const iso = (column: string) => `CONVERT(varchar(23), ${column}, 126) + 'Z'`;
const NOT_INSTALLED = 'Los controles de agentes todavía no están instalados en este ambiente.';

function parseJson<T>(value: unknown): T | null {
  try {
    return typeof value === 'string' ? (JSON.parse(value) as T) : null;
  } catch {
    return null;
  }
}

async function ready<T>(work: (pool: sql.ConnectionPool) => Promise<T>): Promise<T> {
  return withMssqlPool(async (pool) => {
    const found = await pool.request().query<{ id: number | null }>("SELECT OBJECT_ID(N'dbo.agent_control', N'U') AS id");
    if (!found.recordset[0]?.id) throw new AgentControlsError(NOT_INSTALLED, 503);
    return work(pool);
  });
}

/** `companyIds` limits the agents to those companies; null means all of them. */
export async function listControls(companyIds: number[] | null = null): Promise<AgentControlsRow[]> {
  return ready(async (pool) => {
    const r = await pool.request().input('companies', sql.NVarChar(sql.MAX), companyIds ? JSON.stringify(companyIds) : null).query(`
      SELECT c.id_agent, a.code, a.display_name, c.revision, c.is_enabled, c.turns_per_day, c.decider_enabled, c.updated_by,
             ${iso('c.updated_at')} AS updated_at, c.catalog_json, c.usage_json, c.applied_revision,
             ${iso('c.applied_at')} AS applied_at, ${iso('c.last_seen_at')} AS last_seen_at
      FROM dbo.agent_control c JOIN dbo.agent a ON a.id_agent = c.id_agent
      WHERE @companies IS NULL OR EXISTS (SELECT 1 FROM dbo.agent_company ac JOIN OPENJSON(@companies) j ON TRY_CONVERT(INT, j.value) = ac.id_company WHERE ac.id_agent = c.id_agent)
      ORDER BY a.display_name;`);
    return r.recordset.map((x) => ({
      idAgent: x.id_agent, code: x.code, name: x.display_name, revision: x.revision, enabled: Boolean(x.is_enabled),
      turnsPerDay: x.turns_per_day, deciderEnabled: Boolean(x.decider_enabled), updatedBy: x.updated_by, updatedAt: x.updated_at,
      catalog: parseJson<Catalog>(x.catalog_json), usage: parseJson(x.usage_json), appliedRevision: x.applied_revision,
      appliedAt: x.applied_at, lastSeenAt: x.last_seen_at,
    }));
  });
}

export async function findControls(code: string, companyIds: number[] | null = null): Promise<AgentControlsRow> {
  const row = (await listControls(companyIds)).find((x) => x.code === code);
  if (!row) throw new AgentControlsError('Ese agente no tiene controles configurados.', 404);
  return row;
}

export async function listRules(idAgent: number): Promise<StoredRule[]> {
  return ready(async (pool) => {
    const r = await pool.request().input('agent', sql.Int, idAgent).query(`
      SELECT id_rule AS id, person, target_kind, target, company, access, effect, reason, ${iso('ends_at')} AS ends_at,
             created_by, ${iso('created_at')} AS created_at
      FROM dbo.agent_control_rule WHERE id_agent = @agent AND is_active = 1 ORDER BY id_rule;`);
    return r.recordset as StoredRule[];
  });
}

export async function listHistory(idAgent: number) {
  return ready(async (pool) => {
    const r = await pool.request().input('agent', sql.Int, idAgent).query(`
      SELECT TOP 50 id_log AS id, revision, action, before_json, after_json, changed_by, ${iso('changed_at')} AS changed_at
      FROM dbo.agent_control_log WHERE id_agent = @agent ORDER BY id_log DESC;
      SELECT TOP 50 CONVERT(varchar(10), day, 126) AS day, person, tool, company, rule_name, attempts, ${iso('last_at')} AS last_at
      FROM dbo.agent_control_block WHERE id_agent = @agent AND day >= DATEADD(day, -30, SYSUTCDATETIME()) ORDER BY last_at DESC;`);
    const [log, blocks] = r.recordsets as unknown as [Array<Record<string, unknown>>, Array<Record<string, unknown>>];
    return {
      history: log.map(({ before_json, after_json, ...x }) => ({ ...x, before: parseJson(before_json), after: parseJson(after_json) })),
      blocks,
    };
  });
}

export interface ConnectionSnapshot {
  takenAt: string;
  agents: Array<{ agent: string; connections: Connection[] }>;
}

/** The last photo of what the other agents reach. An operator publishes it without keys; the web never reads the source. */
export async function readConnectionSnapshot(): Promise<ConnectionSnapshot | null> {
  return withMssqlPool(async (pool) => {
    const found = await pool.request().query<{ id: number | null }>("SELECT OBJECT_ID(N'dbo.agent_connection_snapshot', N'U') AS id");
    if (!found.recordset[0]?.id) return null;
    const r = await pool.request().query(`SELECT TOP 1 content_json, ${iso('taken_at')} AS taken_at FROM dbo.agent_connection_snapshot ORDER BY id_snapshot DESC;`);
    const row = r.recordset[0];
    const agents = parseJson<ConnectionSnapshot['agents']>(row?.content_json);
    if (!Array.isArray(agents)) return null;
    return {
      takenAt: row.taken_at,
      agents: agents.filter((a) => typeof a?.agent === 'string' && Array.isArray(a.connections)).map((a) => ({ agent: a.agent, connections: a.connections.filter(isConnection) })),
    };
  });
}

/** Name and photo of the people behind the changes of one agent. */
export async function listAuthors(emails: string[]): Promise<Record<string, ChangeAuthor>> {
  const wanted = [...new Set(emails.filter(Boolean))];
  if (!wanted.length) return {};
  return withMssqlPool(async (pool) => {
    const r = await pool.request().input('emails', sql.NVarChar(sql.MAX), JSON.stringify(wanted)).query<{ email: string; name: string | null; image: string | null }>(
      'SELECT LOWER(LTRIM(RTRIM(u.email))) AS email, u.name, u.image FROM dbo.[user] u JOIN OPENJSON(@emails) j ON LOWER(LTRIM(RTRIM(u.email))) = LOWER(j.value);'
    );
    const users = new Map(r.recordset.map((u) => [u.email, u]));
    return Object.fromEntries(wanted.map((email) => [email, describeAuthor(email, users.get(email.trim().toLowerCase()))]));
  });
}

/** Active users for the person field. */
export async function listPeople(): Promise<Array<{ email: string; name: string }>> {
  return withMssqlPool(async (pool) => {
    const r = await pool.request().query<{ email: string; name: string | null }>(
      "SELECT LOWER(LTRIM(RTRIM(email))) AS email, name FROM dbo.[user] WHERE isActive = 1 AND email LIKE '%_@_%' ORDER BY name;"
    );
    const seen = new Set<string>();
    return r.recordset.filter((u) => !seen.has(u.email) && seen.add(u.email)).map((u) => ({ email: u.email, name: u.name?.trim() || u.email }));
  });
}

/** Runs one change on the revision that the administrator saw. Someone else's newer change gives a 409. */
async function change<T>(
  idAgent: number, revision: number, actor: string, action: string,
  work: (request: () => sql.Request) => Promise<{ before: unknown; after: unknown; result: T }>
): Promise<T> {
  return ready(async (pool) => {
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const request = () => new sql.Request(tx).input('agent', sql.Int, idAgent).input('actor', sql.NVarChar(255), actor.slice(0, 255));
      const next = await request().input('revision', sql.Int, revision).query(`
        UPDATE dbo.agent_control SET revision = revision + 1, updated_by = @actor, updated_at = SYSUTCDATETIME()
        WHERE id_agent = @agent AND revision = @revision;`);
      if (next.rowsAffected[0] !== 1) throw new AgentControlsError('Otra persona cambió los controles. Revise la versión actual e intente de nuevo.', 409);
      const { before, after, result } = await work(request);
      await request()
        .input('revision', sql.Int, revision + 1)
        .input('action', sql.VarChar(20), action)
        .input('before', sql.NVarChar(2000), before ? JSON.stringify(before) : null)
        .input('after', sql.NVarChar(2000), after ? JSON.stringify(after) : null)
        .query('INSERT INTO dbo.agent_control_log (id_agent, revision, action, before_json, after_json, changed_by) VALUES (@agent, @revision, @action, @before, @after, @actor);');
      await tx.commit();
      return result;
    } catch (error) {
      await tx.rollback().catch(() => undefined);
      throw error;
    }
  });
}

export interface ControlSettings {
  enabled: boolean;
  turnsPerDay: number;
  deciderEnabled: boolean;
}

export async function saveSettings(current: AgentControlsRow, revision: number, settings: ControlSettings, actor: string): Promise<void> {
  await change(current.idAgent, revision, actor, 'settings', async (request) => {
    await request()
      .input('enabled', sql.Bit, settings.enabled)
      .input('turns', sql.Int, settings.turnsPerDay)
      .input('decider', sql.Bit, settings.deciderEnabled)
      .query('UPDATE dbo.agent_control SET is_enabled = @enabled, turns_per_day = @turns, decider_enabled = @decider WHERE id_agent = @agent;');
    const before = { enabled: current.enabled, turnsPerDay: current.turnsPerDay, deciderEnabled: current.deciderEnabled };
    return { before, after: settings, result: undefined };
  });
}

/** Creates a rule, or replaces one: the old version stays in the table as inactive. */
export async function saveRule(idAgent: number, revision: number, rule: RuleInput, replaces: number | null, actor: string): Promise<void> {
  const before = replaces ? (await listRules(idAgent)).find((r) => r.id === replaces) : null;
  if (replaces && !before) throw new AgentControlsError('Esa regla ya no está activa.', 404);
  await change(idAgent, revision, actor, before ? 'rule-edited' : 'rule-added', async (request) => {
    if (replaces) await request().input('rule', sql.Int, replaces).query('UPDATE dbo.agent_control_rule SET is_active = 0 WHERE id_rule = @rule AND id_agent = @agent;');
    await request()
      .input('person', sql.NVarChar(255), rule.person)
      .input('kind', sql.VarChar(10), rule.target_kind)
      .input('target', sql.NVarChar(120), rule.target)
      .input('company', sql.NVarChar(60), rule.company)
      .input('access', sql.VarChar(5), rule.access)
      .input('effect', sql.VarChar(7), rule.effect)
      .input('reason', sql.NVarChar(300), rule.reason)
      .input('ends', sql.VarChar(23), rule.ends_at ? rule.ends_at.slice(0, 23) : null)
      .query(`INSERT INTO dbo.agent_control_rule (id_agent, person, target_kind, target, company, access, effect, reason, ends_at, created_by)
              VALUES (@agent, @person, @kind, @target, @company, @access, @effect, @reason, CONVERT(datetime2(3), @ends, 126), @actor);`);
    return { before, after: rule, result: undefined };
  });
}

/** Retires one rule, or the equal rules behind one switch, in a single revision. */
export async function disableRules(idAgent: number, revision: number, rules: StoredRule[], actor: string): Promise<void> {
  await change(idAgent, revision, actor, 'rule-disabled', async (request) => {
    for (const { id } of rules) {
      const done = await request().input('rule', sql.Int, id).query('UPDATE dbo.agent_control_rule SET is_active = 0 WHERE id_rule = @rule AND id_agent = @agent AND is_active = 1;');
      if (done.rowsAffected[0] !== 1) throw new AgentControlsError('Esa regla ya no está activa.', 409);
    }
    return { before: rules[0], after: null, result: undefined };
  });
}

/** The document the runtime reads. The signature uses the key of the agent, which both sides already have. */
export async function signedControls(code: string, agentKey: string): Promise<{ payload: string; signature: string }> {
  const row = await findControls(code);
  const rules = (await listRules(row.idAgent)).map(({ id, person, target_kind, target, company, access, effect, ends_at }) => ({
    id, person, target_kind, target, company, access, effect, ends_at,
  }));
  const [{ grantsFor }, { linksFor }, { signedGrants }] = await Promise.all([import('./memory-store'), import('./link-store'), import('./grant-store')]);
  const [memory, links, grants] = await Promise.all([grantsFor(row.idAgent), linksFor(row.idAgent, row.code), signedGrants(row.idAgent)]);
  // Each part arrives with its tables. An older environment signs an older version of the document.
  const parts = memory && links && grants ? { schema_version: 5, memory, links, grants } : memory && links ? { schema_version: 4, memory, links } : memory ? { schema_version: 3, memory } : { schema_version: 2 };
  const payload = JSON.stringify({
    ...parts, agent: row.code, revision: row.revision, updated_by: row.updatedBy, enabled: row.enabled,
    turns_per_day: row.turnsPerDay, decider_enabled: row.deciderEnabled, rules,
  });
  return { payload, signature: createHmac('sha256', agentKey).update(payload, 'utf8').digest('hex') };
}

export interface RuntimeReport {
  appliedRevision: number;
  catalog: Catalog;
  usage: Record<string, unknown>;
  blocks: Array<{ day: string; person: string; tool: string; company: string; rule: string; attempts: number }>;
  /** How many times the agent read the memory of another agent or of a space. */
  memoryReads?: Array<{ day: string; place: string; reads: number }>;
  /** Requests between agents by link. */
  linkCalls?: Array<{ day: string; link: number; answered: number; refused: number }>;
}

/** The runtime tells which version it applies, what it can do and what it refused. Counts only, never content. */
export async function saveReport(idAgent: number, report: RuntimeReport): Promise<void> {
  await ready(async (pool) => {
    const saved = await pool.request()
      .input('agent', sql.Int, idAgent)
      .input('applied', sql.Int, report.appliedRevision)
      .input('catalog', sql.NVarChar(sql.MAX), JSON.stringify(report.catalog))
      .input('usage', sql.NVarChar(2000), JSON.stringify(report.usage).slice(0, 2000))
      .query(`UPDATE dbo.agent_control SET catalog_json = @catalog, usage_json = @usage, last_seen_at = SYSUTCDATETIME(),
                applied_at = CASE WHEN applied_revision = @applied THEN applied_at ELSE SYSUTCDATETIME() END, applied_revision = @applied
              WHERE id_agent = @agent;`);
    if (saved.rowsAffected[0] !== 1) throw new AgentControlsError('Ese agente no tiene controles configurados.', 404);
    for (const b of report.blocks.slice(0, 100)) {
      await pool.request()
        .input('agent', sql.Int, idAgent)
        .input('day', sql.VarChar(10), b.day)
        .input('person', sql.NVarChar(200), b.person)
        .input('tool', sql.NVarChar(100), b.tool)
        .input('company', sql.NVarChar(60), b.company)
        .input('rule', sql.NVarChar(70), b.rule)
        .input('attempts', sql.Int, b.attempts)
        .query(`
          UPDATE dbo.agent_control_block SET last_at = CASE WHEN attempts < @attempts THEN SYSUTCDATETIME() ELSE last_at END, attempts = @attempts
          WHERE id_agent = @agent AND day = @day AND person = @person AND tool = @tool AND company = @company AND rule_name = @rule;
          IF @@ROWCOUNT = 0 INSERT INTO dbo.agent_control_block (id_agent, day, person, tool, company, rule_name, attempts, last_at)
            VALUES (@agent, @day, @person, @tool, @company, @rule, @attempts, SYSUTCDATETIME());`);
    }
  });
}
