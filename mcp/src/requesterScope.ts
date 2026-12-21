/**
 * Requester-scoped reads (2026-12-16, Nicolás Rivera, SynerLink conv 1 msgs 56364–56374).
 *
 * Problem: the read tools for requests, cases, attachments and notes answered with the COMPANY scope
 * of the agent key. Anyone chatting with an agent could read what the agent's key can read, even when
 * that person cannot open it in SynerLink.
 *
 * Fix, behind a per-key flag (read scope mode):
 *   - 'company'   (default): current behavior, company scope of the key only.
 *   - 'requester': every covered read is made on behalf of the AUTHOR of the chat message the agent is
 *                  answering (conversation_id + message_id, verified by resolverTurnoProyectos, the same
 *                  mechanism as dashboard_* and kronos_create_ticket). Effective access =
 *                  key company scope ∩ agent role scope ∩ what that person sees in SynerLink.
 *   - 'system':    explicit maintenance keys (e.g. Orus); keeps the company scope even if the global
 *                  default changes later.
 *
 * Where the mode comes from (first match wins):
 *   1. file keys (MCP_API_KEYS): the optional "readScope" field;
 *   2. table dbo.agent_read_scope (agent_code → mode), cached 60 s, so it can be enabled per agent
 *      key without a restart;
 *   3. env MCP_READ_SCOPE_DEFAULT ('company' when unset).
 *   MCP_REQUESTER_SCOPE_ENABLED=false is the global kill switch (everything back to 'company').
 *
 * Agent role scope: dbo.agent_read_scope_process lists the process categories (or whole request
 * categories) an agent may read. With rows, only those are visible. Without rows (no role configured),
 * the agent FAILS CLOSED for sensitive processes only: pharmacovigilance (health data), the categories
 * in dbo.sensitive_process_category and names that look like payroll, salary, incapacity, disciplinary,
 * human resources or clinical records. Everything else keeps the person scope.
 *
 * Person scope mirrors the SynerLink UI:
 *   Requests: requester, final executor, task assignee/executor, process or category manager
 *   (request-assigned), viewer/preparer of the flow with its department scope (viewer-request),
 *   the "Solicitudes Generales" board subprocess in the request company (general-requests), and the
 *   pharmacovigilance subprocess in the company for those reports (pharmacovigilance/access.ts).
 *   Attachments of a RESTRICTED flow: only participants (canReadRequestDocuments), and without links.
 *   Cases: help-desk technicians (subprocess 1 roster) see every case; anyone else only the cases they
 *   requested or that are assigned to them (MY_TICKETS_SCOPE_SQL, lib/help-desk/requesterSql.js).
 */
import { Prisma, queryReadOnly } from './db.js';
import type { AuthScope } from './auth.js';
import { codigoAgente, ProyectosRechazo } from './proyectos/nucleo.js';
import { resolverTurnoProyectos } from './proyectos/turno.js';

export type ReadScopeMode = 'company' | 'requester' | 'system';
export const READ_SCOPE_MODES: readonly ReadScopeMode[] = ['company', 'requester', 'system'];

export const REQUESTER_TURN_REQUIRED =
  'Esta consulta se hace a nombre de la persona que le escribe. Pase el conversation_id y el message_id EXACTOS del mensaje que está atendiendo (los trae la cabecera del canal de SynerLink). Sin ellos no puedo mostrar solicitudes, casos, notas ni adjuntos.';
export const REQUESTER_NOT_VISIBLE =
  'No encontrado o no autorizado: la persona que le escribe no puede ver esa solicitud o caso en SynerLink (o el rol de este asistente no lo cubre).';
export const RESTRICTED_DOCUMENTS =
  'Los adjuntos de este flujo son de acceso restringido: solo los participantes de la solicitud los ven, y solo en el visor de SynerLink.';

/** UI subprocesses used by the person scope. */
export const BOARD_SUBPROCESS_URL = '/process/request-general/general-requests';
export const PHARMACOVIGILANCE_SUBPROCESS_URL = '/process/request-general/pharmacovigilance';
export const PHARMACOVIGILANCE_MODULE_KEY = 'pharmacovigilance';
/** Technovigilance (medical devices, 2026-12-20): same health-data rules, its own subprocess. */
export const TECHNOVIGILANCE_SUBPROCESS_URL = '/process/request-general/technovigilance';
export const TECHNOVIGILANCE_MODULE_KEY = 'technovigilance';
export const HELP_DESK_TECHNICIAN_SUBPROCESS_ID = 1;

/**
 * Name patterns of sensitive processes (SQL LIKE, accent-insensitive by '_'). Safety net when the
 * agent has no role scope; the explicit list lives in dbo.sensitive_process_category.
 */
export const SENSITIVE_NAME_PATTERNS: readonly string[] = [
  '%n_mina%',
  '%salari%',
  '%incapacidad%',
  '%disciplinari%',
  '%gesti_n humana%',
  '%talento humano%',
  '%historia cl_nica%',
  '%ex_men_s m_dico%',
  '%liquidaci_n laboral%',
  '%liquidaci_n de contrato%',
  '%prestaciones sociales%',
  '%seguridad y salud%',
];

export interface AgentReadScopeRow {
  mode: ReadScopeMode;
  roleName: string | null;
  includeHelpDesk: boolean;
  allowedProcessIds: number[];
  allowedCategoryIds: number[];
}

export interface ReadScopeConfig {
  byAgent: Map<string, AgentReadScopeRow>;
  sensitiveProcessIds: number[];
  sensitiveCategoryIds: number[];
  /** category_request.module_key exists (pharmacovigilance module deployed in this database). */
  pharmacovigilanceModule: boolean;
}

export const EMPTY_READ_SCOPE_CONFIG: ReadScopeConfig = {
  byAgent: new Map(),
  sensitiveProcessIds: [],
  sensitiveCategoryIds: [],
  pharmacovigilanceModule: true,
};

/** PURE: normalizes a mode value; anything unknown is null (ignored). */
export function parseReadScopeMode(value: unknown): ReadScopeMode | null {
  const v = String(value ?? '').trim().toLowerCase();
  return (READ_SCOPE_MODES as readonly string[]).includes(v) ? (v as ReadScopeMode) : null;
}

export function requesterScopeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.MCP_REQUESTER_SCOPE_ENABLED ?? 'true').trim().toLowerCase();
  return !['off', '0', 'false', 'no'].includes(v);
}

/** PURE: effective mode of a key. */
export function resolveReadScopeMode(
  scope: Pick<AuthScope, 'agent' | 'agentCode' | 'readScope'>,
  config: ReadScopeConfig,
  env: NodeJS.ProcessEnv = process.env
): ReadScopeMode {
  if (!requesterScopeEnabled(env)) return 'company';
  const fromFile = parseReadScopeMode(scope.readScope);
  if (fromFile) return fromFile;
  const code = codigoAgente(scope as AuthScope);
  const row = code ? config.byAgent.get(code) : undefined;
  if (row) return row.mode;
  return parseReadScopeMode(env.MCP_READ_SCOPE_DEFAULT) ?? 'company';
}

function isMissingTable(err: unknown): boolean {
  const e = err as { message?: string; meta?: { code?: string | number } } | null;
  return String(e?.meta?.code ?? '') === '208' || /Invalid object name/i.test(String(e?.message ?? ''));
}

/** Reads the three tables. A missing table means "nothing configured" (older environment). */
export async function loadReadScopeConfig(): Promise<ReadScopeConfig> {
  const byAgent = new Map<string, AgentReadScopeRow>();
  try {
    const rows = await queryReadOnly<{ agent_code: string; mode: string; role_name: string | null; include_help_desk: boolean | number | null }>(
      Prisma.sql`SELECT agent_code, mode, role_name, include_help_desk FROM dbo.agent_read_scope`
    );
    for (const r of rows) {
      const mode = parseReadScopeMode(r.mode);
      const code = String(r.agent_code ?? '').trim().toLowerCase();
      if (!mode || !code) continue;
      byAgent.set(code, {
        mode,
        roleName: r.role_name,
        includeHelpDesk: !(r.include_help_desk === false || Number(r.include_help_desk) === 0),
        allowedProcessIds: [],
        allowedCategoryIds: [],
      });
    }
  } catch (err) {
    if (!isMissingTable(err)) throw err;
  }
  try {
    const rows = await queryReadOnly<{ agent_code: string; id_process_category: number | null; id_category_request: number | null }>(
      Prisma.sql`SELECT agent_code, id_process_category, id_category_request FROM dbo.agent_read_scope_process`
    );
    for (const r of rows) {
      const code = String(r.agent_code ?? '').trim().toLowerCase();
      const entry = byAgent.get(code);
      if (!entry) continue;
      if (r.id_process_category != null) entry.allowedProcessIds.push(Number(r.id_process_category));
      if (r.id_category_request != null) entry.allowedCategoryIds.push(Number(r.id_category_request));
    }
  } catch (err) {
    if (!isMissingTable(err)) throw err;
  }
  const sensitiveProcessIds: number[] = [];
  const sensitiveCategoryIds: number[] = [];
  try {
    const rows = await queryReadOnly<{ id_process_category: number | null; id_category_request: number | null }>(
      Prisma.sql`SELECT id_process_category, id_category_request FROM dbo.sensitive_process_category`
    );
    for (const r of rows) {
      if (r.id_process_category != null) sensitiveProcessIds.push(Number(r.id_process_category));
      if (r.id_category_request != null) sensitiveCategoryIds.push(Number(r.id_category_request));
    }
  } catch (err) {
    if (!isMissingTable(err)) throw err;
  }
  const pv = await queryReadOnly<{ present: number | null }>(
    Prisma.sql`SELECT COL_LENGTH('dbo.category_request', 'module_key') AS present`
  );
  return { byAgent, sensitiveProcessIds, sensitiveCategoryIds, pharmacovigilanceModule: pv[0]?.present != null };
}

export const READ_SCOPE_TTL_MS = 60_000;

/**
 * 60 s cache. On a load error the LAST GOOD config stays (a transient error must not switch a
 * requester-scoped key back to company scope); with no good config yet, the error propagates and the
 * tool fails (closed).
 */
export function createReadScopeStore(opts: { load?: () => Promise<ReadScopeConfig>; ttlMs?: number; now?: () => number } = {}) {
  const load = opts.load ?? loadReadScopeConfig;
  const ttl = opts.ttlMs ?? READ_SCOPE_TTL_MS;
  const now = opts.now ?? Date.now;
  let cached: ReadScopeConfig | null = null;
  let loadedAt = Number.NEGATIVE_INFINITY;
  let inFlight: Promise<ReadScopeConfig> | null = null;
  return {
    async get(): Promise<ReadScopeConfig> {
      if (cached && now() - loadedAt < ttl) return cached;
      if (!inFlight) {
        inFlight = load()
          .then((c) => {
            cached = c;
            loadedAt = now();
            return c;
          })
          .catch((err: unknown) => {
            console.error('[mcp] read scope config could not be loaded:', (err as Error).message);
            if (cached) return cached;
            throw err;
          })
          .finally(() => {
            inFlight = null;
          });
      }
      return inFlight;
    },
  };
}

const defaultStore = createReadScopeStore();
export function getReadScopeConfig(): Promise<ReadScopeConfig> {
  return defaultStore.get();
}

/* ───────────────────────────── Person of the turn ───────────────────────────── */

export interface RequesterPerson {
  idUser: string;
  email: string;
  name: string;
  /** Companies where the person has the "Solicitudes Generales" board subprocess. */
  boardCompanyIds: number[];
  /** Companies where the person has the pharmacovigilance subprocess. */
  pharmacovigilanceCompanyIds: number[];
  /** Companies where the person has the technovigilance subprocess (absent = none). */
  technovigilanceCompanyIds?: number[];
  /** Help-desk technician roster (sees every case, like the UI board). */
  isHelpDeskTechnician: boolean;
}

export interface RoleScope {
  agentCode: string;
  roleName: string | null;
  /** null = no role configured (fail closed only for sensitive processes). */
  allowedProcessIds: number[] | null;
  allowedCategoryIds: number[] | null;
  includeHelpDesk: boolean;
  sensitiveProcessIds: number[];
  sensitiveCategoryIds: number[];
  /** false = the database has no pharmacovigilance module yet (no module_key column). */
  pharmacovigilanceModule?: boolean;
}

export type ReadGate =
  | { mode: 'company' | 'system' }
  | { mode: 'requester'; person: RequesterPerson; role: RoleScope };

export interface TurnArgs {
  conversation_id?: number;
  message_id?: number;
}

export interface GateDeps {
  getConfig?: () => Promise<ReadScopeConfig>;
  resolveTurn?: (scope: AuthScope, idConversation: number, idMessage: number) => Promise<{ concesion: { idUser: string } }>;
  loadPerson?: (idUser: string) => Promise<RequesterPerson | null>;
  env?: NodeJS.ProcessEnv;
}

/** Loads the facts of the person that the visibility SQL needs (3 small read-only queries). */
export async function loadRequesterPerson(idUser: string): Promise<RequesterPerson | null> {
  const users = await queryReadOnly<{ id: string; email: string | null; name: string | null; isActive: boolean | number | null; role: string | null }>(
    Prisma.sql`SELECT TOP 1 u.id, u.email, u.name, u.isActive, u.role FROM [user] u WHERE u.id = ${idUser}`
  );
  const u = users[0];
  if (!u || u.isActive === false || u.isActive === 0 || u.role === 'supplier' || !u.email) return null;
  const subs = await queryReadOnly<{ url: string | null; id_subprocess: number; id_company: number }>(Prisma.sql`
    SELECT LOWER(LTRIM(RTRIM(ISNULL(s.subprocess_url, '')))) AS url, s.id_subprocess, cu.id_company
    FROM subprocess_user_company suc
    INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
    INNER JOIN subprocess s ON s.id_subprocess = suc.id_subprocess
    WHERE cu.id_user = ${idUser}
      AND (s.id_subprocess = ${HELP_DESK_TECHNICIAN_SUBPROCESS_ID}
           OR LOWER(LTRIM(RTRIM(ISNULL(s.subprocess_url, '')))) IN (${BOARD_SUBPROCESS_URL}, ${PHARMACOVIGILANCE_SUBPROCESS_URL}, ${TECHNOVIGILANCE_SUBPROCESS_URL}))
  `);
  const uniq = (xs: number[]) => [...new Set(xs.filter((x) => Number.isInteger(x) && x > 0))].sort((a, b) => a - b);
  return {
    idUser: String(u.id),
    email: String(u.email).trim().toLowerCase(),
    name: String(u.name ?? '').trim(),
    boardCompanyIds: uniq(subs.filter((s) => s.url === BOARD_SUBPROCESS_URL).map((s) => Number(s.id_company))),
    pharmacovigilanceCompanyIds: uniq(subs.filter((s) => s.url === PHARMACOVIGILANCE_SUBPROCESS_URL).map((s) => Number(s.id_company))),
    technovigilanceCompanyIds: uniq(subs.filter((s) => s.url === TECHNOVIGILANCE_SUBPROCESS_URL).map((s) => Number(s.id_company))),
    isHelpDeskTechnician: subs.some((s) => Number(s.id_subprocess) === HELP_DESK_TECHNICIAN_SUBPROCESS_ID),
  };
}

export class RequesterScopeRejection extends Error {}

/**
 * Decides how a covered read tool runs. In 'requester' mode it verifies the turn and loads the person;
 * any failure is a Spanish rejection (never falls back to the company scope).
 */
export async function resolveReadGate(scope: AuthScope, args: TurnArgs, deps: GateDeps = {}): Promise<ReadGate> {
  let config: ReadScopeConfig;
  try {
    config = await (deps.getConfig ?? getReadScopeConfig)();
  } catch {
    // Config never loaded (database down at start): file/env settings still apply; a database-only
    // setting cannot be known, and the data queries would fail on the same database anyway.
    config = EMPTY_READ_SCOPE_CONFIG;
  }
  const mode = resolveReadScopeMode(scope, config, deps.env);
  if (mode !== 'requester') return { mode };
  const conv = Number(args.conversation_id);
  const msg = Number(args.message_id);
  if (!Number.isInteger(conv) || conv <= 0 || !Number.isInteger(msg) || msg <= 0) {
    throw new RequesterScopeRejection(REQUESTER_TURN_REQUIRED);
  }
  let idUser: string;
  try {
    const turn = await (deps.resolveTurn ?? resolverTurnoProyectos)(scope, conv, msg);
    idUser = turn.concesion.idUser;
  } catch (err) {
    if (err instanceof ProyectosRechazo) throw new RequesterScopeRejection(err.message);
    throw err;
  }
  const person = await (deps.loadPerson ?? loadRequesterPerson)(idUser);
  if (!person) throw new RequesterScopeRejection('No autorizado: la persona que le escribe no está activa en SynerLink.');
  const code = codigoAgente(scope);
  const row = config.byAgent.get(code);
  const configured = Boolean(row && (row.allowedProcessIds.length > 0 || row.allowedCategoryIds.length > 0));
  return {
    mode: 'requester',
    person,
    role: {
      agentCode: code,
      roleName: row?.roleName ?? null,
      allowedProcessIds: configured ? [...row!.allowedProcessIds] : null,
      allowedCategoryIds: configured ? [...row!.allowedCategoryIds] : null,
      includeHelpDesk: row ? row.includeHelpDesk : true,
      sensitiveProcessIds: [...config.sensitiveProcessIds],
      sensitiveCategoryIds: [...config.sensitiveCategoryIds],
      pharmacovigilanceModule: config.pharmacovigilanceModule,
    },
  };
}

/* ───────────────────────────── Visibility SQL ───────────────────────────── */

const SQL_ALIAS = /^[A-Za-z_]\w*$/;
function alias(a: string): Prisma.Sql {
  if (!SQL_ALIAS.test(a)) throw new Error('Invalid SQL alias');
  return Prisma.raw(a);
}

function inList(column: Prisma.Sql, ids: number[]): Prisma.Sql {
  return ids.length ? Prisma.sql`${column} IN (${Prisma.join(ids)})` : Prisma.sql`1 = 0`;
}

/**
 * The request belongs to a vigilance category (health data). Without `keys`, both programs
 * (pharmacovigilance and technovigilance); with keys, only those.
 */
export function pharmacovigilanceRequestSql(
  rg: string,
  moduleDeployed = true,
  keys: string[] = [PHARMACOVIGILANCE_MODULE_KEY, TECHNOVIGILANCE_MODULE_KEY]
): Prisma.Sql {
  if (!moduleDeployed) return Prisma.sql`1 = 0`;
  return Prisma.sql`EXISTS (
    SELECT 1 FROM process_category_request_general pv_p
    INNER JOIN process_category pv_pc ON pv_pc.id = pv_p.id_process_category
    INNER JOIN category_request pv_cr ON pv_cr.id = pv_pc.id_category_request
    WHERE pv_p.id_request_general = ${alias(rg)}.id AND pv_cr.module_key IN (${Prisma.join(keys)})
  )`;
}

/** The request is sensitive (fail-closed list when the agent has no role scope). */
export function sensitiveRequestSql(
  rg: string,
  role: Pick<RoleScope, 'sensitiveProcessIds' | 'sensitiveCategoryIds' | 'pharmacovigilanceModule'>
): Prisma.Sql {
  const names = SENSITIVE_NAME_PATTERNS.map(
    (p) => Prisma.sql`ISNULL(sn_pc.process, '') LIKE ${p} OR ISNULL(sn_cr.category, '') LIKE ${p}`
  );
  const lists: Prisma.Sql[] = [];
  if (role.sensitiveProcessIds.length) lists.push(inList(Prisma.sql`sn_pc.id`, role.sensitiveProcessIds));
  if (role.sensitiveCategoryIds.length) lists.push(inList(Prisma.sql`sn_cr.id`, role.sensitiveCategoryIds));
  return Prisma.sql`(${pharmacovigilanceRequestSql(rg, role.pharmacovigilanceModule !== false)} OR EXISTS (
    SELECT 1 FROM process_category_request_general sn_p
    INNER JOIN process_category sn_pc ON sn_pc.id = sn_p.id_process_category
    LEFT JOIN category_request sn_cr ON sn_cr.id = sn_pc.id_category_request
    WHERE sn_p.id_request_general = ${alias(rg)}.id AND (${Prisma.join([...lists, ...names], ' OR ')})
  ))`;
}

/** Agent role scope over a request: allowlist when configured, otherwise "not sensitive". */
export function roleRequestSql(rg: string, role: RoleScope): Prisma.Sql {
  if (role.allowedProcessIds === null || role.allowedCategoryIds === null) {
    return Prisma.sql`NOT ${sensitiveRequestSql(rg, role)}`;
  }
  const parts: Prisma.Sql[] = [];
  if (role.allowedProcessIds.length) parts.push(inList(Prisma.sql`rl_pc.id`, role.allowedProcessIds));
  if (role.allowedCategoryIds.length) parts.push(inList(Prisma.sql`rl_pc.id_category_request`, role.allowedCategoryIds));
  return Prisma.sql`EXISTS (
    SELECT 1 FROM process_category_request_general rl_p
    INNER JOIN process_category rl_pc ON rl_pc.id = rl_p.id_process_category
    WHERE rl_p.id_request_general = ${alias(rg)}.id AND (${Prisma.join(parts, ' OR ')})
  )`;
}

/** The person takes part in the request (same rules as canReadRequestDocuments + request-assigned). */
export function participantRequestSql(rg: string, idUser: string): Prisma.Sql {
  const r = alias(rg);
  return Prisma.sql`(
    ${r}.id_requester = ${idUser}
    OR ${r}.id_executor_final = ${idUser}
    OR EXISTS (SELECT 1 FROM task_request_general pt_t WHERE pt_t.id_request_general = ${r}.id AND (pt_t.id_assigned = ${idUser} OR pt_t.id_executor_final = ${idUser}))
    OR EXISTS (
      SELECT 1 FROM process_category_request_general pt_p
      INNER JOIN user_process_category_request_general pt_u ON pt_u.id_process_category = pt_p.id_process_category
      WHERE pt_p.id_request_general = ${r}.id AND pt_u.id_user = ${idUser}
    )
    OR EXISTS (
      SELECT 1 FROM process_category_request_general pt_p2
      INNER JOIN process_category pt_pc ON pt_pc.id = pt_p2.id_process_category
      INNER JOIN user_category_request_general pt_c ON pt_c.id_category = pt_pc.id_category_request
      WHERE pt_p2.id_request_general = ${r}.id AND pt_c.id_user = ${idUser}
    )
  )`;
}

/** Viewer or preparer of the flow (viewer-request), with the department scope of the viewer. */
export function observerRequestSql(rg: string, idUser: string): Prisma.Sql {
  const r = alias(rg);
  return Prisma.sql`EXISTS (
    SELECT 1 FROM process_category_request_general ob_p
    WHERE ob_p.id_request_general = ${r}.id AND (
      EXISTS (
        SELECT 1 FROM viewers_process_category ob_v
        WHERE ob_v.id_process_category = ob_p.id_process_category AND ob_v.id_viewer = ${idUser}
          AND (ISNULL(ob_v.scope_department, 0) = 0 OR EXISTS (
            SELECT 1 FROM department_user ob_dv INNER JOIN department_user ob_dr ON ob_dr.id_department = ob_dv.id_department
            WHERE ob_dv.id_user = ${idUser} AND ob_dr.id_user = ${r}.id_requester))
      )
      OR EXISTS (SELECT 1 FROM preparers_process_category ob_pp WHERE ob_pp.id_process_category = ob_p.id_process_category AND ob_pp.id_preparer = ${idUser})
    )
  )`;
}

/**
 * Full request visibility for the gate: '1 = 1' outside requester mode. Always combined (AND) with the
 * company clause of the key, so it can only narrow.
 */
export function requestVisibilitySql(gate: ReadGate, rg = 'rg'): Prisma.Sql {
  if (gate.mode !== 'requester') return Prisma.sql`1 = 1`;
  const { person, role } = gate;
  const r = alias(rg);
  const deployed = role.pharmacovigilanceModule !== false;
  const pv = pharmacovigilanceRequestSql(rg, deployed);
  const pvOnly = pharmacovigilanceRequestSql(rg, deployed, [PHARMACOVIGILANCE_MODULE_KEY]);
  const tvOnly = pharmacovigilanceRequestSql(rg, deployed, [TECHNOVIGILANCE_MODULE_KEY]);
  return Prisma.sql`(${roleRequestSql(rg, role)} AND (
    ${participantRequestSql(rg, person.idUser)}
    OR (NOT ${pv} AND ${observerRequestSql(rg, person.idUser)})
    OR (NOT ${pv} AND ${inList(Prisma.sql`${r}.id_company`, person.boardCompanyIds)})
    OR (${pvOnly} AND ${inList(Prisma.sql`${r}.id_company`, person.pharmacovigilanceCompanyIds)})
    OR (${tvOnly} AND ${inList(Prisma.sql`${r}.id_company`, person.technovigilanceCompanyIds ?? [])})
  ))`;
}

/** Restricted flow: is this request's process marked restricted_access? */
export function restrictedFlowSql(rg: string): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM process_category_request_general rs_p INNER JOIN process_category rs_pc ON rs_pc.id = rs_p.id_process_category
    WHERE rs_p.id_request_general = ${alias(rg)}.id AND rs_pc.restricted_access = 1
  )`;
}

/** Case visibility (alias of [case]). Technicians: every case; others: MY_TICKETS ownership or assignment. */
export function ticketVisibilitySql(gate: ReadGate, c = 'c'): Prisma.Sql {
  if (gate.mode !== 'requester') return Prisma.sql`1 = 1`;
  if (!gate.role.includeHelpDesk) return Prisma.sql`1 = 0`;
  if (gate.person.isHelpDeskTechnician) return Prisma.sql`1 = 1`;
  const k = alias(c);
  const email = gate.person.email;
  const idUser = gate.person.idUser;
  const subjectName = Prisma.sql`NULLIF(LTRIM(RTRIM(CASE
      WHEN CHARINDEX(' -', ${k}.subject_case) > 0 THEN LEFT(${k}.subject_case, CHARINDEX(' -', ${k}.subject_case) - 1)
      WHEN CHARINDEX('-', ${k}.subject_case) > 0 THEN LEFT(${k}.subject_case, CHARINDEX('-', ${k}.subject_case) - 1)
      ELSE NULL END)), '')`;
  return Prisma.sql`(
    LOWER(LTRIM(RTRIM(NULLIF(LTRIM(RTRIM(${k}.email)), '')))) = ${email}
    OR CAST(${k}.requester AS NVARCHAR(255)) = ${idUser}
    OR EXISTS (SELECT 1 FROM company_user tk_cu WHERE tk_cu.id_user = ${idUser} AND tk_cu.id_company_user = TRY_CAST(${k}.requester AS INT))
    OR EXISTS (SELECT 1 FROM [user] tk_u WHERE tk_u.id = ${idUser} AND NULLIF(LTRIM(RTRIM(tk_u.name)), '') IS NOT NULL AND LTRIM(RTRIM(tk_u.name)) = ${subjectName})
    OR EXISTS (
      SELECT 1 FROM subprocess_user_company tk_s INNER JOIN company_user tk_c ON tk_c.id_company_user = tk_s.id_company_user
      WHERE tk_c.id_user = ${idUser} AND tk_s.id_subprocess_user_company = ${k}.id_technical
    )
  )`;
}

/** Audit tag for a gated call (user id only, never personal data values). */
export function gateAuditTag(gate: ReadGate): { readScope: ReadScopeMode; onBehalfOf?: string; agentRole?: string | null } {
  return gate.mode === 'requester'
    ? { readScope: 'requester', onBehalfOf: gate.person.idUser, agentRole: gate.role.roleName }
    : { readScope: gate.mode };
}
