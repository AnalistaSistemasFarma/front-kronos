import 'server-only';
import { sql } from '../mssqlPool';
import { isLine, orgVersion, validateOrg, type OrgPermission } from './org-rules';
import { historyWords, type OrgAgent, type OrgData, type OrgHistory } from './org-view';
import { isUnlimited, TOPICS } from './rules';
import type { TalkSettings } from './settings';
import { defaultPerDay } from './view';
import { CHART_LOCK, inTransaction, IN_WORK, iso, lockAsker, lockTalks, PRESENT_SECONDS, run, TalkError, toPermission, writePermission, type PermissionRow, type Request } from './store';

/** The organization chart: who reports to whom (dbo.agent_hierarchy) and the lines, which are the permissions of the pairs. */

const HISTORY = 100;

async function requireHierarchy(request: Request): Promise<void> {
  const r = await request().query<{ id: number | null }>("SELECT OBJECT_ID(N'dbo.agent_hierarchy', N'U') AS id");
  if (!r.recordset[0]?.id) throw new TalkError('El organigrama todavía no está instalado en este ambiente.', 503);
}

interface AgentRow { id: number; code: string; name: string; avatarUrl: string | null; avatarAt: Date | null; operator: string | null; area: string | null; known: number; connected: number; now: string }

const READ = `
  DECLARE @area TABLE (id_agent INT, area NVARCHAR(200));
  IF OBJECT_ID(N'dbo.agent_departamento', N'U') IS NOT NULL
    INSERT INTO @area (id_agent, area) EXEC (N'SELECT id_agent, departamento FROM dbo.agent_departamento');
  SELECT a.id_agent AS id, a.code, a.display_name AS name, a.avatar_url AS avatarUrl, a.avatar_updated_at AS avatarAt, ${iso('SYSUTCDATETIME()')} AS now,
    (SELECT TOP (1) f.owner_name FROM dbo.agent_profile f WHERE f.id_agent = a.id_agent) AS operator,
    (SELECT TOP (1) d.area FROM @area d WHERE d.id_agent = a.id_agent) AS area,
    CASE WHEN p.id_agent IS NULL THEN 0 ELSE 1 END AS known,
    CASE WHEN p.last_poll_at > DATEADD(SECOND, -${PRESENT_SECONDS}, SYSUTCDATETIME())
      OR EXISTS (SELECT 1 FROM dbo.agent_talk_request WHERE id_to = a.id_agent AND ${IN_WORK}) THEN 1 ELSE 0 END AS connected
  FROM dbo.agent a LEFT JOIN dbo.agent_talk_presence p ON p.id_agent = a.id_agent WHERE a.is_active = 1 ORDER BY a.display_name, a.code;
  SELECT f.code AS from_code, t.code AS to_code, p.id_to, p.is_blocked, p.all_topics, p.topics_json, p.max_per_day, ${iso('p.ends_at')} AS ends_at
  FROM dbo.agent_talk_permission p JOIN dbo.agent f ON f.id_agent = p.id_from LEFT JOIN dbo.agent t ON t.id_agent = p.id_to;
  SELECT a.code AS agent, b.code AS boss, a.display_name AS agentName, b.display_name AS bossName FROM dbo.agent_hierarchy h JOIN dbo.agent a ON a.id_agent = h.id_agent JOIN dbo.agent b ON b.id_agent = h.id_boss;
  SELECT a.code AS agent, c.company, (SELECT COUNT(*) FROM dbo.company) AS total FROM dbo.agent_company ac
  JOIN dbo.company c ON c.id_company = ac.id_company JOIN dbo.agent a ON a.id_agent = ac.id_agent WHERE a.is_active = 1 ORDER BY ac.is_primary DESC, c.company;`;

/** The agents of the chart: the ones that already connected, and the ones that have a line or a place in the hierarchy. */
async function readState(request: Request) {
  const r = await request().query(READ);
  // The companies are information for the person: no permission reads them.
  const [agents, rows, links, companies = []] = r.recordsets as unknown as [AgentRow[], Array<PermissionRow & { from_code: string; to_code: string | null }>, Array<{ agent: string; boss: string; agentName: string; bossName: string }>, Array<{ agent: string; company: string; total: number }>?];
  const now = new Date(agents[0]?.now ?? Date.now());
  const permissions: OrgPermission[] = rows.map((x) => ({ ...toPermission(x), from: x.from_code, to: x.to_code }));
  const active = new Set(agents.map((a) => a.code));
  // The version covers every row, also the ones that this page does not show.
  const stored = Object.fromEntries(links.map((l) => [l.agent, l.boss]));
  const bosses = Object.fromEntries(links.filter((l) => active.has(l.agent) && active.has(l.boss)).map((l) => [l.agent, l.boss]));
  const lines = permissions.filter((p) => isLine(p, now)).filter((p) => active.has(p.from) && active.has(p.to));
  const used = new Set([...lines.flatMap((l) => [l.from, l.to]), ...Object.entries(bosses).flat()]);
  return {
    now, permissions, stored, bosses, lines, version: orgVersion({ bosses: stored, permissions }), agents: agents.filter((a) => a.known === 1 || used.has(a.code)), companies,
    names: Object.fromEntries(links.flatMap((l) => [[l.agent, l.agentName], [l.boss, l.bossName]])) as Record<string, string>,
  };
}

const companiesOf = (rows: Array<{ company: string; total: number }>) => ({ companies: rows.map((c) => c.company.trim()), allCompanies: rows.length > 1 && rows.length === rows[0].total });

const parsed = (json: string | null): unknown => {
  try {
    return json === null ? null : JSON.parse(json);
  } catch {
    return null;
  }
};

/** The last changes with the names of the people. An address never leaves the server. */
async function readHistory(request: Request, openByDefault: boolean): Promise<OrgHistory[]> {
  const r = await request().query<{ from: string; to: string | null; before_json: string | null; after_json: string; by: string | null; installed: number; at: string }>(`
    SELECT TOP (${HISTORY}) f.display_name AS [from], t.display_name AS [to], l.before_json, l.after_json, ${iso('l.changed_at')} AS at,
      (SELECT TOP (1) u.name FROM dbo.[user] u WHERE LOWER(u.email) = LOWER(l.changed_by)) AS [by],
      CASE WHEN l.changed_by IN (N'agent-org-chart', N'agent-org-chart-rollback') THEN 1 ELSE 0 END AS installed
    FROM dbo.agent_talk_log l JOIN dbo.agent f ON f.id_agent = l.id_from LEFT JOIN dbo.agent t ON t.id_agent = l.id_to ORDER BY l.id_log DESC;`);
  return r.recordset.flatMap((x) => {
    const text = historyWords({ from: x.from, to: x.to, before: parsed(x.before_json), after: parsed(x.after_json) }, [...TOPICS], openByDefault);
    return text ? [{ at: x.at, by: x.by?.trim() || (x.installed === 1 ? 'Instalación' : 'Persona no disponible'), text }] : [];
  });
}

export async function readOrg(settings: TalkSettings): Promise<Omit<OrgData, 'canEdit'>> {
  return run(async (request) => {
    await requireHierarchy(request);
    const state = await readState(request);
    const agents: OrgAgent[] = state.agents.map((a) => ({
      code: a.code, name: a.name, avatarUrl: a.avatarUrl ?? null, avatarVersion: a.avatarAt ? new Date(a.avatarAt).getTime() : null, area: a.area?.trim() || null, operator: a.operator?.trim() || null,
      connected: a.connected === 1, canReceive: !settings.protectedAgents.includes(a.code.toLowerCase()), blocked: state.permissions.some((p) => p.from === a.code && p.to === null && p.blocked),
      ...companiesOf(state.companies.filter((c) => c.agent === a.code)),
    }));
    const shown = new Set(agents.map((a) => a.code));
    // A stored row of a pair replaces the default, also a permission that ended. A row that says the same as the default does not.
    const stored = new Set(state.permissions.filter((p) => !isUnlimited(p) || p.maxPerDay !== defaultPerDay(settings.openByDefault)).map((p) => JSON.stringify([p.from, p.to])));
    const defaults = settings.openByDefault && Object.fromEntries(agents.map(({ code }) => [code, agents.filter((a) => a.canReceive && a.code !== code && !stored.has(JSON.stringify([code, a.code]))).map((a) => a.code).sort()]));
    return {
      agents, ...(defaults && { defaults }), bosses: state.bosses, version: state.version, history: await readHistory(request, settings.openByDefault),
      lines: state.lines.filter((l) => !defaults || !defaults[l.from]?.includes(l.to as string)).map(({ from, to, allTopics, topics, maxPerDay, endsAt }) => ({ from, to: to as string, allTopics, topics, maxPerDay, endsAt })),
      blocked: state.permissions.flatMap(({ from, to, blocked }) => (blocked && to !== null && shown.has(from) && shown.has(to) ? [{ from, to }] : [])),
      topics: TOPICS.map(({ id, label, byCompany, explicit }) => ({ id, label, byCompany, explicit })),
    };
  });
}

async function writeBoss(request: Request, idAgent: number, before: string | null, boss: { id: number; code: string } | null, actor: string): Promise<void> {
  const record = (code: string | null) => JSON.stringify({ kind: 'boss', boss: code });
  await request().input('agent', sql.Int, idAgent).input('boss', sql.Int, boss?.id ?? null).input('actor', sql.NVarChar(255), actor.slice(0, 255))
    .input('before', sql.NVarChar(3000), record(before)).input('after', sql.NVarChar(3000), record(boss?.code ?? null)).query(`
      UPDATE dbo.agent_hierarchy SET id_boss = @boss, changed_by = @actor, changed_at = SYSUTCDATETIME() WHERE id_agent = @agent;
      IF @@ROWCOUNT = 0
        INSERT INTO dbo.agent_hierarchy (id_agent, id_boss, changed_by) VALUES (@agent, @boss, @actor);
      INSERT INTO dbo.agent_talk_log (id_from, id_to, before_json, after_json, id_card, changed_by) VALUES (@agent, @boss, @before, @after, NULL, @actor);`);
}

/** All the changes or none. The checks use what the database has now, not what the page had. */
export async function saveOrg(body: Record<string, unknown>, settings: TalkSettings, companies: string[], actor: string): Promise<void> {
  await inTransaction(async (request) => {
    await requireHierarchy(request);
    await lockTalks(request, CHART_LOCK);
    const listed = await request().query<{ id: number; code: string }>('SELECT id_agent AS id, code FROM dbo.agent WHERE is_active = 1;');
    const idOf = (code: string) => listed.recordset.find((a) => a.code === code)?.id;
    const askers = new Set((Array.isArray(body.lines) ? body.lines : []).map((l: { from?: unknown } | null) => idOf(String(l?.from))).filter((id) => id !== undefined));
    // An authorization card can change a line of the same agent. The order of the locks is always the same.
    for (const id of [...askers].sort((a, b) => a - b)) await lockAsker(request, id);

    const state = await readState(request);
    if (body.version !== state.version) throw new TalkError('Otra persona cambió el organigrama. Recargue la página para ver los cambios.', 409);
    const input = validateOrg(body, { agents: state.agents.map((a) => a.code), hidden: state.names, bosses: state.stored, permissions: state.permissions, openByDefault: settings.openByDefault }, settings.protectedAgents, companies, state.now);
    if ('error' in input) throw new TalkError(input.error, 400);
    const id = (code: string) => {
      const found = idOf(code);
      if (found === undefined) throw new TalkError('Ese agente no está activo.', 404);
      return found;
    };
    for (const { agent, boss } of input.value.bosses) await writeBoss(request, id(agent), state.stored[agent] ?? null, boss ? { id: id(boss), code: boss } : null, actor);
    for (const { from, to, next } of input.value.lines) await writePermission(request, id(from), id(to), next, actor, null);
  });
}
