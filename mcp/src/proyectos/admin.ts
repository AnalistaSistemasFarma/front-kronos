/**
 * Project ADMINISTRATION by an agent on behalf of the person of the turn (2026-12-17, approved by
 * Nicolás Rivera, SynerLink conv 1 msgs 56670–56711). Until now an agent could only READ projects from
 * its chat and PROPOSE changes from a thread. With these rules it can change the project itself:
 *   - proyecto_actualizar: dates (start, planned end, real end), status, progress, priority, description;
 *   - proyecto_miembros:   add a member, remove a member, change a member's role (editor / reader).
 *
 * WHO. The person is the AUTHOR of the chat message the agent is answering (conversation_id + message_id,
 * same proof as the project reads, dashboard_* and kronos_create_ticket). The model never types whose
 * name it acts in. The message may come from the agent's main chat (direct or group delivered to it) or
 * from a thread of THIS project that belongs to the agent or was delivered to it (parity with threads).
 *
 * WHAT. Exactly what that person can do in the project screen (front parity):
 *   - dates, status, progress, priority: the project OWNER or a SynerLink administrator who is a member
 *     (PATCH /api/proyectos/[id]/schedule);
 *   - description: the OWNER only (PATCH /api/proyectos/[id]);
 *   - add a member and change roles: the OWNER only; remove: the owner removes anyone except an owner,
 *     anyone else only removes themself (app/api/proyectos/[id]/miembros);
 *   - always: member of the project, "Proyectos" module in some company, project not archived.
 * And the agent must be designated in the project (chat_project_agent or the agent it was created with),
 * unless the person is the agent's own owner (agent_profile.owner_email / private_owner_email).
 *
 * CONFIRMATION. A call without `confirm` only PREVIEWS: it validates everything and returns before → after
 * plus a confirmation text with a code. The code is a hash of the project, the change, the person, the agent
 * and the CURRENT values, so it stops matching when anything changes. The agent shows an ApprovalCard whose
 * button replies that exact text. The apply call passes the message_id of that reply: the server checks that
 * the message is the person's, at most MCP_PROJECT_ADMIN_CONFIRM_MINUTES old (30), equal to the expected
 * text and not used before, then re-validates and applies in ONE transaction with the audit row.
 * MCP_PROJECT_ADMIN_PROGRESS_DIRECT=on (default off) lets a change of ONLY the progress apply at once.
 *
 * AUDIT. chat_project_event (append-only by trigger): entity 'propuesta' (the agent proposes, the person
 * confirms), action 'admin_aplicar' or 'admin_denegar', via 'mcp', id_user = the person, id_agent = the
 * agent, `changes` = { field: [before, after] }. The confirmation message id goes in the detail
 * "(mensaje #<id>)" and makes each confirmation single-use.
 *
 * The rules replicate lib/proyectos/schedule-rules.ts, priority-rules.ts and lib/chat/projects-rules.ts
 * (the MCP compiles only src/); test/project-admin.test.ts compares them with the front.
 */
import { createHash } from 'node:crypto';
import { Prisma } from '../db.js';
import type { TxClient } from '../write.js';
import type { AuthScope } from '../auth.js';
import { codigoAgente, fechaDeDb, ProyectosRechazo, rolDeDb, type Rol } from './nucleo.js';
import { isAdminUserRole, isAgentOwner, maxHorasTurno, motivoRechazoTurno, RECHAZO_TURNO } from './turno.js';
import { computeHealth, computeProgress, priorityLabelOf, type ProjectHealth, type ProjectPriority, type ProjectStatus, type ScheduleTaskRow } from './schedule.js';

export type AdminDb = Pick<TxClient, '$queryRaw' | '$executeRaw'>;

/** A rejection the agent must repeat to the person as is (Spanish, says what is missing). */
export class ProjectAdminRejection extends ProyectosRechazo {}

/* ───────────────────────────── Configuration ───────────────────────────── */

/** MCP_PROJECT_ADMIN_PROGRESS_DIRECT=on: a change of ONLY the progress applies without confirmation. Default off. */
export function progressDirectOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return ['on', '1', 'true', 'yes'].includes(String(env.MCP_PROJECT_ADMIN_PROGRESS_DIRECT ?? 'off').trim().toLowerCase());
}

/** Minutes a confirmation message is valid (MCP_PROJECT_ADMIN_CONFIRM_MINUTES, 5 to 120, default 30). */
export function confirmMaxMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.MCP_PROJECT_ADMIN_CONFIRM_MINUTES ?? '');
  return Number.isFinite(n) && n >= 5 && n <= 120 ? Math.floor(n) : 30;
}

/* ───────────────────────────── Front rules (replicated) ───────────────────────────── */

export const PROJECT_STATUSES = ['planned', 'in_progress', 'on_hold', 'finished', 'cancelled'] as const;
export const PROJECT_PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;
const STATUS_LABELS: Record<ProjectStatus, string> = {
  planned: 'Planeado',
  in_progress: 'En curso',
  on_hold: 'En pausa',
  finished: 'Finalizado',
  cancelled: 'Cancelado',
};
const HEALTH_LABELS: Record<ProjectHealth, string> = { on_track: 'Al día', at_risk: 'En riesgo', delayed: 'Atrasado', closed: 'Cerrado' };
const ROLE_LABELS: Record<Rol, string> = { owner: 'dueño', editor: 'editor', reader: 'lector' };

/** Mirror of MAX_PROJECT_MEMBERS, MAX_OWNED_PROJECTS and MAX_PROJECT_DESCRIPTION_CHARS (lib/chat/projects-rules.ts). */
export const MAX_PROJECT_MEMBERS = 20;
export const MAX_OWNED_PROJECTS = 30;
export const MAX_PROJECT_DESCRIPTION_CHARS = 1_000;
/** Mirror of MAX_PROJECT_SPAN_DAYS (lib/proyectos/schedule-rules.ts). */
export const MAX_PROJECT_SPAN_DAYS = 5 * 366;
export const OWNER_CAP_REOPEN_ERROR = `El dueño de este proyecto ya tiene ${MAX_OWNED_PROJECTS} proyectos abiertos (sin contar finalizados ni cancelados). Archive o finalice uno de ellos antes de reabrir este.`;
const PROJECTS_MODULE_URL = '/process/proyectos';
/** Same subprocess as checkAdminPrivileges (lib/access-control.ts). */
const ADMIN_USERS_SUBPROCESS_URL = '/process/administration/users';

export interface ScheduleValues {
  startDate: string;
  plannedEndDate: string;
  actualEndDate: string | null;
  status: ProjectStatus;
  progressOverride: number | null;
}

/** `denied` marks a PERMISSION rejection (audited as admin_denegar); other errors are plain validation. */
export type Check<T> = { ok: true; value: T } | { ok: false; error: string; denied?: boolean };

const DAY_MS = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const daysBetween = (a: string, b: string) => Math.round((utc(b) - utc(a)) / DAY_MS);

/** Mirror of esFechaIso (lib/proyectos/cronograma-rules.ts): a real calendar day between 2000 and 2100. */
export function isIsoDay(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y = 0, m = 0, d = 0] = v.split('-').map(Number);
  const f = new Date(Date.UTC(y, m - 1, d));
  if (f.getUTCFullYear() !== y || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return false;
  return v >= '2000-01-01' && v <= '2100-12-31';
}

export function isProjectStatus(v: unknown): v is ProjectStatus {
  return typeof v === 'string' && (PROJECT_STATUSES as readonly string[]).includes(v);
}

export function isClosedStatus(s: ProjectStatus): boolean {
  return s === 'finished' || s === 'cancelled';
}

const SCHEDULE_FIELDS = ['startDate', 'plannedEndDate', 'actualEndDate', 'status', 'progressOverride'] as const;

/**
 * Mirror of normalizeProjectSchedule (lib/proyectos/schedule-rules.ts) for a change on an EXISTING project:
 * only the fields present change; returns the complete merged schedule or the same Spanish error.
 */
export function mergeProjectSchedule(raw: Record<string, unknown>, base: ScheduleValues, today: string): Check<ScheduleValues> {
  if (!SCHEDULE_FIELDS.some((c) => raw[c] !== undefined)) return { ok: false, error: 'No hay nada que cambiar.' };
  const v: ScheduleValues = { ...base };
  if (raw.startDate !== undefined) {
    if (!isIsoDay(raw.startDate)) return { ok: false, error: 'La fecha de inicio no es válida (AAAA-MM-DD).' };
    v.startDate = raw.startDate;
  }
  if (raw.plannedEndDate !== undefined) {
    if (!isIsoDay(raw.plannedEndDate)) return { ok: false, error: 'La fecha de fin planeada no es válida (AAAA-MM-DD).' };
    v.plannedEndDate = raw.plannedEndDate;
  }
  if (raw.status !== undefined && raw.status !== null && raw.status !== '') {
    if (!isProjectStatus(raw.status)) return { ok: false, error: 'El estado debe ser planeado, en curso, en pausa, finalizado o cancelado.' };
    v.status = raw.status;
  }
  if (raw.actualEndDate !== undefined) {
    if (raw.actualEndDate === null || raw.actualEndDate === '') v.actualEndDate = null;
    else if (!isIsoDay(raw.actualEndDate)) return { ok: false, error: 'La fecha real de cierre no es válida (AAAA-MM-DD).' };
    else v.actualEndDate = raw.actualEndDate;
  }
  if (raw.progressOverride !== undefined) {
    const p = raw.progressOverride;
    if (p === null || p === '') v.progressOverride = null;
    else if (typeof p !== 'number' || !Number.isInteger(p) || p < 0 || p > 100) {
      return { ok: false, error: 'El avance manual debe ser un número entero entre 0 y 100.' };
    } else v.progressOverride = p;
  }
  if (v.plannedEndDate < v.startDate) return { ok: false, error: 'La fecha de fin planeada no puede ser anterior a la de inicio.' };
  if (daysBetween(v.startDate, v.plannedEndDate) > MAX_PROJECT_SPAN_DAYS) return { ok: false, error: 'Un proyecto no puede durar más de cinco años.' };
  if (isClosedStatus(v.status)) {
    if (!v.actualEndDate) v.actualEndDate = today < v.startDate ? v.startDate : today;
  } else {
    v.actualEndDate = null;
  }
  if (v.actualEndDate) {
    if (v.actualEndDate < v.startDate) return { ok: false, error: 'La fecha real de cierre no puede ser anterior a la de inicio.' };
    if (v.actualEndDate > today && v.actualEndDate > v.startDate) return { ok: false, error: 'La fecha real de cierre no puede ser futura.' };
  }
  return { ok: true, value: v };
}

/** Mirror of normalizeProjectPriority (lib/proyectos/priority-rules.ts). */
export function normalizePriority(raw: unknown): Check<ProjectPriority | null> {
  if (raw === null || raw === '' || raw === 'none') return { ok: true, value: null };
  if (typeof raw === 'string' && (PROJECT_PRIORITIES as readonly string[]).includes(raw)) return { ok: true, value: raw as ProjectPriority };
  return { ok: false, error: 'La prioridad debe ser crítica, alta, media, baja o sin prioridad.' };
}

/** Mirror of normalizeProjectDescription (lib/chat/projects-rules.ts). */
export function normalizeDescription(raw: unknown): Check<string | null> {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, error: 'La descripción debe ser texto.' };
  const value = raw.replace(/\r\n/g, '\n').trim();
  if (!value) return { ok: true, value: null };
  if (value.length > MAX_PROJECT_DESCRIPTION_CHARS) return { ok: false, error: `La descripción no puede pasar de ${MAX_PROJECT_DESCRIPTION_CHARS} caracteres.` };
  return { ok: true, value };
}

/** Mirror of suggestScheduleDefaults + scheduleValuesOf: stored values, or the suggested dates when missing. */
export function scheduleBaseOf(
  row: { created_at: Date | string | null; start_date: Date | string | null; planned_end_date: Date | string | null; actual_end_date: Date | string | null; status: string | null; progress_override: number | null; dates_suggested: boolean | number | null },
  tasks: readonly ScheduleTaskRow[],
  today: string
): { values: ScheduleValues; suggested: boolean } {
  let start = fechaDeDb(row.start_date);
  let plannedEnd = fechaDeDb(row.planned_end_date);
  let suggested = row.dates_suggested === true || row.dates_suggested === 1;
  if (!start || !plannedEnd) {
    const created = fechaDeDb(row.created_at) ?? today;
    const maxEnd = tasks.reduce<string | null>((m, t) => (isIsoDay(t.endDate) && (!m || t.endDate > m) ? t.endDate : m), null);
    const suggestedEnd = maxEnd !== null && maxEnd >= created ? maxEnd : new Date(utc(created) + 30 * DAY_MS).toISOString().slice(0, 10);
    start = start ?? created;
    plannedEnd = plannedEnd && plannedEnd >= start ? plannedEnd : suggestedEnd;
    suggested = true;
  }
  return {
    values: {
      startDate: start,
      plannedEndDate: plannedEnd,
      actualEndDate: fechaDeDb(row.actual_end_date),
      status: isProjectStatus(row.status) ? row.status : 'in_progress',
      progressOverride: row.progress_override === null || row.progress_override === undefined ? null : Number(row.progress_override),
    },
    suggested,
  };
}

/* ───────────────────────────── Who asks: the turn ───────────────────────────── */

/** Agent of the key (same columns as the project reads). */
export interface AgentRow {
  id_agent: number;
  code: string;
  display_name: string;
  id_subprocess: number | null;
}

/**
 * The message row. Same columns as the project reads (turno.ts), whose SQL alias for "delivered to this
 * agent" is kept so motivoRechazoTurno can judge it; plus the project, the body and the age.
 */
export interface AdminTurnRow {
  id_conversation: number;
  kind: string;
  conv_agent: number;
  conv_user: string;
  conv_archived: boolean | number;
  role: string;
  id_user_author: string | null;
  reciente: number | boolean; // english-check-ignore: legacy SQL alias shared with turno.ts (motivoRechazoTurno)
  entregado_al_agente: number; // english-check-ignore: legacy SQL alias shared with turno.ts (motivoRechazoTurno)
  name: string | null;
  email: string | null;
  isActive: boolean | number | null;
  user_role: string | null;
  id_project: number | null;
  body: string | null;
  age_seconds: number;
}

/**
 * PURE: does the message prove who writes to this agent about THIS project? Main chat (same rule as the
 * reads, motivoRechazoTurno) or a thread of the same project that belongs to the agent or was delivered to it.
 */
export function adminTurnRejection(row: AdminTurnRow | undefined, idAgent: number, idProject: number): string | null {
  if (!row) return 'el mensaje no existe en esa conversación';
  if (row.kind !== 'project') return motivoRechazoTurno(row, idAgent);
  if (row.conv_archived === true || row.conv_archived === 1) return 'la conversación está archivada';
  if (row.role !== 'user' || !row.id_user_author) return 'el mensaje no lo escribió una persona';
  if (!(row.reciente === 1 || row.reciente === true)) return 'el mensaje es antiguo';
  if (Number(row.id_project) !== Number(idProject)) return 'el hilo es de otro proyecto';
  if (Number(row.conv_agent) !== Number(idAgent) && !(Number(row.entregado_al_agente) > 0)) return 'el hilo no es de este agente ni se le entregó el mensaje';
  if (row.isActive === false || row.isActive === 0 || row.user_role === 'supplier') return 'la persona está inactiva';
  return null;
}

export interface AdminTurn {
  agent: AgentRow;
  idConversation: number;
  idMessage: number;
  kind: string;
  idUser: string;
  person: string;
  email: string;
  userRole: string | null;
  body: string;
  ageSeconds: number;
}

/** Resolves the person of the message for the agent of the key. Any failure: the same rejection. */
export async function resolveAdminTurn(scope: AuthScope, idConversation: number, idMessage: number, idProject: number, db: AdminDb): Promise<AdminTurn> {
  const code = codigoAgente(scope);
  if (!code) throw new ProjectAdminRejection('Esta llave no identifica a un agente de SynerLink.');
  const agents = await db.$queryRaw<AgentRow[]>(Prisma.sql`
    SELECT TOP 1 a.id_agent, a.code, a.display_name, a.id_subprocess FROM agent a WHERE LOWER(a.code) = ${code} AND a.is_active = 1
  `);
  const agent = agents[0];
  if (!agent) throw new ProjectAdminRejection('Esta llave no identifica a un agente activo de SynerLink.');
  if (![idConversation, idMessage, idProject].every((n) => Number.isInteger(n) && n > 0)) throw new ProjectAdminRejection(RECHAZO_TURNO);
  const hours = maxHorasTurno();
  const rows = await db.$queryRaw<AdminTurnRow[]>(Prisma.sql`
    SELECT TOP 1 c.id AS id_conversation, c.kind, c.id_agent AS conv_agent, c.id_user AS conv_user, c.archived AS conv_archived, c.id_project,
      m.role, m.id_user_author, m.body,
      CASE WHEN m.created_at > DATEADD(HOUR, ${-hours}, SYSUTCDATETIME()) THEN 1 ELSE 0 END AS reciente,
      DATEDIFF(SECOND, m.created_at, SYSUTCDATETIME()) AS age_seconds,
      (SELECT COUNT(1) FROM chat_message_delivery d WHERE d.id_message = m.id AND d.id_agent = ${agent.id_agent}) AS entregado_al_agente,
      u.name, u.email, u.isActive, u.role AS user_role
    FROM chat_message m
    INNER JOIN chat_conversation c ON c.id = m.id_conversation
    LEFT JOIN [user] u ON u.id = m.id_user_author
    WHERE m.id = ${idMessage} AND m.id_conversation = ${idConversation}
  `);
  const row = rows[0];
  const reason = adminTurnRejection(row, Number(agent.id_agent), idProject);
  if (reason) {
    console.error(`[project-admin] turn rejected for ${agent.code} (conv ${idConversation}, msg ${idMessage}, project ${idProject}): ${reason}`);
    throw new ProjectAdminRejection(RECHAZO_TURNO);
  }
  return {
    agent,
    idConversation,
    idMessage,
    kind: row!.kind,
    idUser: row!.id_user_author!,
    person: row!.name?.trim() || String(row!.email ?? ''),
    email: String(row!.email ?? ''),
    userRole: row!.user_role,
    body: String(row!.body ?? ''),
    ageSeconds: Math.max(0, Number(row!.age_seconds ?? 0)),
  };
}

/* ───────────────────────────── The project and the person in it ───────────────────────────── */

export interface AdminProjectRow {
  id_project: number;
  name: string;
  description: string | null;
  archived: boolean | number;
  created_at: Date | string | null;
  start_date: Date | string | null;
  planned_end_date: Date | string | null;
  actual_end_date: Date | string | null;
  status: string | null;
  progress_override: number | null;
  dates_suggested: boolean | number | null;
  priority: string | null;
  member_role: string | null;
  agent_designated: number | boolean;
  has_module: number | boolean;
  has_admin_subprocess: number | boolean;
}

export interface MemberRow {
  id_user: string;
  role: string;
  name: string | null;
  email: string | null;
}

export interface ProjectSnapshot {
  idProject: number;
  name: string;
  description: string | null;
  archived: boolean;
  schedule: ScheduleValues;
  datesSuggested: boolean;
  priority: ProjectPriority | null;
  tasks: ScheduleTaskRow[];
  members: MemberRow[];
}

export interface Actor {
  idUser: string;
  person: string;
  /** null = not a member. */
  role: Rol | null;
  /** SynerLink administrator (user.role admin/super_user or the Users administration subprocess). */
  isAdmin: boolean;
  hasModule: boolean;
  agentDesignated: boolean;
  isAgentOwner: boolean;
}

const truthy = (v: unknown) => v === true || v === 1 || v === '1';

function priorityOrNull(v: unknown): ProjectPriority | null {
  const p = normalizePriority(v);
  return p.ok ? p.value : null;
}

/** Loads the project, its tasks and members, and the person's place in it. `lock` takes an update lock on the row. */
export async function loadProject(
  db: AdminDb,
  idProject: number,
  turn: Pick<AdminTurn, 'idUser' | 'person' | 'email' | 'userRole'> & { idAgent: number },
  today: string,
  opts: { lock?: boolean; isAgentOwner?: (idAgent: number, email: string) => Promise<boolean> } = {}
): Promise<{ snapshot: ProjectSnapshot; actor: Actor } | null> {
  const hint = opts.lock ? Prisma.sql`WITH (UPDLOCK, ROWLOCK)` : Prisma.empty;
  const rows = await db.$queryRaw<AdminProjectRow[]>(Prisma.sql`
    SELECT TOP 1 p.id_project, p.name, p.description, p.archived, p.created_at, p.start_date, p.planned_end_date, p.actual_end_date,
      p.status, p.progress_override, p.dates_suggested, p.priority, m.role AS member_role,
      CASE WHEN p.id_agent = ${turn.idAgent} OR EXISTS (SELECT 1 FROM chat_project_agent pa WHERE pa.id_project = p.id_project AND pa.id_agent = ${turn.idAgent}) THEN 1 ELSE 0 END AS agent_designated,
      CASE WHEN EXISTS (
        SELECT 1 FROM subprocess_user_company suc
        INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
        INNER JOIN subprocess s ON s.id_subprocess = suc.id_subprocess
        WHERE cu.id_user = ${turn.idUser} AND s.subprocess_url = ${PROJECTS_MODULE_URL}
      ) THEN 1 ELSE 0 END AS has_module,
      CASE WHEN EXISTS (
        SELECT 1 FROM subprocess_user_company suc
        INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
        INNER JOIN subprocess s ON s.id_subprocess = suc.id_subprocess
        WHERE cu.id_user = ${turn.idUser} AND LOWER(LTRIM(RTRIM(ISNULL(s.subprocess_url, '')))) = ${ADMIN_USERS_SUBPROCESS_URL}
      ) THEN 1 ELSE 0 END AS has_admin_subprocess
    FROM chat_project p ${hint}
    LEFT JOIN chat_project_member m ON m.id_project = p.id_project AND m.id_user = ${turn.idUser}
    WHERE p.id_project = ${idProject}
  `);
  const p = rows[0];
  if (!p) return null;
  const taskRows = await db.$queryRaw<{ start_date: Date; end_date: Date; status: string; progress: number | null; is_milestone: boolean | number }[]>(Prisma.sql`
    SELECT TOP 300 t.start_date, t.end_date, t.status, t.progress, t.is_milestone FROM chat_project_task t WHERE t.id_project = ${idProject}
  `);
  const members = await db.$queryRaw<MemberRow[]>(Prisma.sql`
    SELECT TOP 100 m.id_user, m.role, u.name, u.email
    FROM chat_project_member m LEFT JOIN [user] u ON u.id = m.id_user
    WHERE m.id_project = ${idProject}
    ORDER BY m.id_project_member
  `);
  const tasks: ScheduleTaskRow[] = taskRows.map((t) => ({
    startDate: fechaDeDb(t.start_date) ?? '',
    endDate: fechaDeDb(t.end_date) ?? '',
    status: t.status,
    progress: t.progress === null ? null : Number(t.progress),
    isMilestone: truthy(t.is_milestone),
  }));
  const base = scheduleBaseOf(p, tasks, today);
  const ownerCheck = opts.isAgentOwner ?? ((idAgent: number, email: string) => isAgentOwner(idAgent, email, db));
  return {
    snapshot: {
      idProject: Number(p.id_project),
      name: p.name,
      description: p.description,
      archived: truthy(p.archived),
      schedule: base.values,
      datesSuggested: base.suggested,
      priority: priorityOrNull(p.priority),
      tasks,
      members: members.map((m) => ({ id_user: m.id_user, role: m.role, name: m.name, email: m.email })),
    },
    actor: {
      idUser: turn.idUser,
      person: turn.person,
      role: p.member_role === null || p.member_role === undefined ? null : rolDeDb(p.member_role),
      isAdmin: isAdminUserRole(turn.userRole) || truthy(p.has_admin_subprocess),
      hasModule: truthy(p.has_module),
      agentDesignated: truthy(p.agent_designated),
      isAgentOwner: truthy(p.agent_designated) ? false : await ownerCheck(turn.idAgent, turn.email),
    },
  };
}

/** PURE: the access gate common to every change (front parity). Null = it may continue. */
export function accessRejection(s: ProjectSnapshot | null, a: Actor | null): string | null {
  if (!s || !a) return 'Proyecto no encontrado.';
  if (!a.agentDesignated && !a.isAgentOwner) {
    return 'Usted no está designado en este proyecto. El dueño del proyecto debe agregarlo en Proyectos → Agentes antes de que usted lo administre.';
  }
  if (a.role === null) return `${a.person} no es miembro de este proyecto: no puede cambiarlo. El dueño del proyecto debe invitarla primero.`;
  if (!a.hasModule) return `${a.person} no tiene el permiso Proyectos en ninguna empresa. Debe pedirlo a un administrador de SynerLink.`;
  if (s.archived) return 'El proyecto está archivado. Restáurelo para hacer cambios.';
  return null;
}

/* ───────────────────────────── Plans (pure) ───────────────────────────── */

export interface FieldDiff {
  field: string;
  label: string;
  before: string;
  after: string;
}

export interface ProjectUpdateInput {
  start_date?: string;
  planned_end_date?: string;
  actual_end_date?: string | null;
  status?: string;
  progress?: number | null;
  priority?: string | null;
  description?: string | null;
}

export interface ProjectUpdatePlan {
  diff: FieldDiff[];
  /** { field: [before, after] } with raw values, for chat_project_event.changes. */
  raw: Record<string, [unknown, unknown]>;
  schedule: ScheduleValues | null;
  priority: { value: ProjectPriority | null } | null;
  description: { value: string | null } | null;
  reopening: boolean;
  progressOnly: boolean;
  progress: { before: number; after: number };
  health: { before: ProjectHealth; after: ProjectHealth };
}

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k) && (o as Record<string, unknown>)[k] !== undefined;

function effectiveProgress(v: ScheduleValues, computed: number | null): number {
  if (v.status === 'finished') return 100;
  if (v.progressOverride !== null) return v.progressOverride;
  return computed ?? 0;
}

function progressLabel(v: ScheduleValues, computed: number | null): string {
  if (v.status === 'finished') return '100 % (finalizado)';
  return v.progressOverride !== null ? `${v.progressOverride} % (manual)` : `${computed ?? 0} % (calculado por las tareas)`;
}

const dash = (v: string | null) => v ?? '—';

/** PURE: what a proyecto_actualizar call would change, with the front's rules and permissions. */
export function planProjectUpdate(s: ProjectSnapshot, input: ProjectUpdateInput, a: Actor, today: string): Check<ProjectUpdatePlan> {
  const wantsSchedule = ['start_date', 'planned_end_date', 'actual_end_date', 'status', 'progress'].some((k) => has(input, k));
  const wantsPriority = has(input, 'priority');
  const wantsDescription = has(input, 'description');
  if (!wantsSchedule && !wantsPriority && !wantsDescription) return { ok: false, error: 'No hay nada que cambiar: indique al menos un campo.' };
  if (wantsDescription && a.role !== 'owner') {
    return { ok: false, error: `Solo el dueño del proyecto puede cambiar la descripción, y ${a.person} es ${ROLE_LABELS[a.role ?? 'reader']}.`, denied: true };
  }
  if ((wantsSchedule || wantsPriority) && a.role !== 'owner' && !a.isAdmin) {
    return { ok: false, error: `Solo el dueño del proyecto o la administración de SynerLink pueden cambiar fechas, estado, avance y prioridad, y ${a.person} es ${ROLE_LABELS[a.role ?? 'reader']}.`, denied: true };
  }
  const diff: FieldDiff[] = [];
  const raw: Record<string, [unknown, unknown]> = {};
  const computed = computeProgress(s.tasks);
  let schedule: ScheduleValues | null = null;
  if (wantsSchedule) {
    const merged = mergeProjectSchedule(
      {
        startDate: input.start_date,
        plannedEndDate: input.planned_end_date,
        actualEndDate: input.actual_end_date,
        status: input.status,
        progressOverride: input.progress,
      },
      s.schedule,
      today
    );
    if (!merged.ok) return merged;
    schedule = merged.value;
    const b = s.schedule;
    const n = schedule;
    const add = (field: string, label: string, before: unknown, after: unknown, show: (x: unknown) => string) => {
      if (before === after) return;
      diff.push({ field, label, before: show(before), after: show(after) });
      raw[field] = [before, after];
    };
    add('start_date', 'Fecha de inicio', b.startDate, n.startDate, (x) => dash(x as string | null));
    add('planned_end_date', 'Fin planeado', b.plannedEndDate, n.plannedEndDate, (x) => dash(x as string | null));
    add('actual_end_date', 'Cierre real', b.actualEndDate, n.actualEndDate, (x) => dash(x as string | null));
    add('status', 'Estado', b.status, n.status, (x) => STATUS_LABELS[x as ProjectStatus]);
    if (b.progressOverride !== n.progressOverride) {
      diff.push({ field: 'progress', label: 'Avance', before: progressLabel(b, computed), after: progressLabel(n, computed) });
      raw.progress = [b.progressOverride, n.progressOverride];
    }
    // Confirming suggested dates is a change too (the front clears dates_suggested on any schedule save).
    if (diff.length === 0 && s.datesSuggested) {
      diff.push({ field: 'dates_suggested', label: 'Fechas sugeridas', before: 'sugeridas', after: 'confirmadas' });
      raw.dates_suggested = [true, false];
    }
  }
  let priority: ProjectUpdatePlan['priority'] = null;
  if (wantsPriority) {
    const p = normalizePriority(input.priority);
    if (!p.ok) return p;
    priority = { value: p.value };
    if (p.value !== s.priority) {
      diff.push({ field: 'priority', label: 'Prioridad', before: priorityLabelOf(s.priority), after: priorityLabelOf(p.value) });
      raw.priority = [s.priority, p.value];
    }
  }
  let description: ProjectUpdatePlan['description'] = null;
  if (wantsDescription) {
    const d = normalizeDescription(input.description);
    if (!d.ok) return d;
    description = { value: d.value };
    if (d.value !== (s.description ?? null)) {
      diff.push({ field: 'description', label: 'Descripción', before: dash(s.description), after: dash(d.value) });
      raw.description = [s.description, d.value];
    }
  }
  if (diff.length === 0) return { ok: false, error: 'No hay nada que cambiar: el proyecto ya tiene esos valores.' };
  const after = schedule ?? s.schedule;
  const progressBefore = effectiveProgress(s.schedule, computed);
  const progressAfter = effectiveProgress(after, computed);
  return {
    ok: true,
    value: {
      diff,
      raw,
      schedule,
      priority,
      description,
      reopening: isClosedStatus(s.schedule.status) && !isClosedStatus(after.status),
      progressOnly: Object.keys(raw).length === 1 && 'progress' in raw,
      progress: { before: progressBefore, after: progressAfter },
      health: {
        before: computeHealth(s.schedule.status, s.schedule.startDate, s.schedule.plannedEndDate, progressBefore, today),
        after: computeHealth(after.status, after.startDate, after.plannedEndDate, progressAfter, today),
      },
    },
  };
}

export type MemberAction = 'add' | 'remove' | 'change_role';

export interface TargetUser {
  id: string;
  name: string | null;
  email: string;
  isActive: boolean;
  isSupplier: boolean;
  hasModule: boolean;
}

export type MemberOp = { kind: 'insert'; idUser: string; role: 'editor' | 'reader' } | { kind: 'delete'; idUser: string } | { kind: 'update'; idUser: string; role: 'editor' | 'reader' };

export interface MemberPlan {
  diff: FieldDiff[];
  raw: Record<string, [unknown, unknown]>;
  op: MemberOp;
  target: { idUser: string; name: string; email: string };
}

const who = (t: { name: string | null; email: string | null }) => t.name?.trim() || t.email || 'esa persona';

/** PURE: what a proyecto_miembros call would change (rules of app/api/proyectos/[id]/miembros). */
export function planMemberChange(s: ProjectSnapshot, a: Actor, action: MemberAction, target: TargetUser | null, roleRaw: string | undefined): Check<MemberPlan> {
  if (!target) return { ok: false, error: 'No encontré a esa persona en SynerLink: revise el correo.' };
  const name = who(target);
  const current = s.members.find((m) => m.id_user === target.id);
  const currentRole = current ? rolDeDb(current.role) : null;
  if (roleRaw === 'owner') return { ok: false, error: 'El rol de dueño no se asigna desde aquí: un proyecto solo cambia de dueño en SynerLink.' };
  if (action === 'add') {
    if (a.role !== 'owner') return { ok: false, error: `Solo el dueño del proyecto puede invitar, y ${a.person} es ${ROLE_LABELS[a.role ?? 'reader']}.`, denied: true };
    if (current) return { ok: false, error: `${name} ya es miembro (${ROLE_LABELS[currentRole!]}). Para cambiar su rol use la acción change_role.` };
    if (!target.isActive || target.isSupplier || !target.hasModule) {
      return { ok: false, error: `${name} no podría entrar: necesita estar activa y tener el permiso Proyectos en alguna empresa. Pida primero el permiso.` };
    }
    if (s.members.length + 1 > MAX_PROJECT_MEMBERS) return { ok: false, error: `Un proyecto admite máximo ${MAX_PROJECT_MEMBERS} miembros.` };
    const role = roleRaw === undefined || roleRaw === '' ? 'editor' : roleRaw;
    if (role !== 'editor' && role !== 'reader') return { ok: false, error: 'El rol debe ser editor o lector.' };
    return {
      ok: true,
      value: {
        diff: [{ field: 'member', label: `Miembro ${name}`, before: 'no es miembro', after: ROLE_LABELS[role] }],
        raw: { [`member:${target.id}`]: [null, role] },
        op: { kind: 'insert', idUser: target.id, role },
        target: { idUser: target.id, name, email: target.email },
      },
    };
  }
  if (!current) return { ok: false, error: `${name} no está en el proyecto.` };
  if (action === 'change_role') {
    if (a.role !== 'owner') return { ok: false, error: `Solo el dueño del proyecto puede cambiar roles, y ${a.person} es ${ROLE_LABELS[a.role ?? 'reader']}.`, denied: true };
    if (currentRole === 'owner') return { ok: false, error: 'El rol del dueño no se cambia.' };
    if (roleRaw !== 'editor' && roleRaw !== 'reader') return { ok: false, error: 'El rol debe ser editor o lector.' };
    if (roleRaw === currentRole) return { ok: false, error: `${name} ya es ${ROLE_LABELS[currentRole]}: no hay nada que cambiar.` };
    return {
      ok: true,
      value: {
        diff: [{ field: 'member', label: `Rol de ${name}`, before: ROLE_LABELS[currentRole!], after: ROLE_LABELS[roleRaw] }],
        raw: { [`member:${target.id}`]: [currentRole, roleRaw] },
        op: { kind: 'update', idUser: target.id, role: roleRaw },
        target: { idUser: target.id, name, email: target.email },
      },
    };
  }
  // remove: mirror of canRemoveMember (lib/chat/projects-rules.ts).
  if (currentRole === 'owner') return { ok: false, error: 'El dueño no se puede retirar del proyecto.' };
  if (a.role !== 'owner' && a.idUser !== target.id) return { ok: false, error: 'Solo el dueño del proyecto puede retirar a otras personas.', denied: true };
  return {
    ok: true,
    value: {
      diff: [{ field: 'member', label: `Miembro ${name}`, before: ROLE_LABELS[currentRole!], after: 'retirado del proyecto' }],
      raw: { [`member:${target.id}`]: [currentRole, null] },
      op: { kind: 'delete', idUser: target.id },
      target: { idUser: target.id, name, email: target.email },
    },
  };
}

/* ───────────────────────────── Confirmation ───────────────────────────── */

/** Stable JSON (sorted keys) so the same change always hashes the same. */
export function stableJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
    .join(',')}}`;
}

/** Code of a change: project + tool + request + person + agent + the CURRENT state. 8 hex chars, upper case. */
export function confirmationCode(parts: { idProject: number; tool: string; request: unknown; idUser: string; agentCode: string; state: unknown }): string {
  return createHash('sha256').update(stableJson(parts)).digest('hex').slice(0, 8).toUpperCase();
}

export function confirmationText(idProject: number, code: string): string {
  return `CONFIRMAR CAMBIO PROYECTO #${idProject} ${code}`;
}

/** Comparable form of a chat message: no accents, upper case, single spaces, no closing punctuation or markup. */
export function normalizeConfirmation(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!]+$/, '')
    .toUpperCase();
}

export function isConfirmationOf(body: string, expected: string): boolean {
  return normalizeConfirmation(body) === normalizeConfirmation(expected);
}

/** Marker of the confirmation message in the audit detail; it makes each confirmation single-use. */
export function confirmationMarker(idMessage: number): string {
  return `(mensaje #${idMessage})`;
}

/** OpenUI block of the ApprovalCard the agent shows (the button replies the exact confirmation text). */
export function approvalCardBlock(title: string, description: string, confirmation: string): string {
  const card = `ApprovalCard(${JSON.stringify(title)}, ${JSON.stringify(description)}, [{label: "Aplicar cambio", reply: ${JSON.stringify(confirmation)}, tone: "primary"}, {label: "Cancelar", reply: "Cancelar el cambio", tone: "default"}])`;
  return ['```openui', `root = card`, `card = ${card}`, '```'].join('\n');
}

/* ───────────────────────────── Writes ───────────────────────────── */

const isoOrNull = (v: string | null) => (v === null ? Prisma.sql`NULL` : Prisma.sql`CAST(${v} AS date)`);

/** Applies a validated project update (same columns as the front's save functions). */
export async function writeProjectUpdate(db: AdminDb, idProject: number, plan: ProjectUpdatePlan, idUser: string): Promise<void> {
  const sets: Prisma.Sql[] = [];
  if (plan.schedule) {
    const v = plan.schedule;
    sets.push(
      Prisma.sql`start_date = ${isoOrNull(v.startDate)}`,
      Prisma.sql`planned_end_date = ${isoOrNull(v.plannedEndDate)}`,
      Prisma.sql`actual_end_date = ${isoOrNull(v.actualEndDate)}`,
      Prisma.sql`status = ${v.status}`,
      Prisma.sql`progress_override = ${v.progressOverride}`,
      Prisma.sql`dates_suggested = 0`
    );
  }
  if (plan.priority) sets.push(Prisma.sql`priority = ${plan.priority.value}`);
  if (plan.schedule || plan.priority) sets.push(Prisma.sql`schedule_updated_by = ${idUser.slice(0, 320)}`, Prisma.sql`schedule_updated_at = SYSUTCDATETIME()`);
  if (plan.description) sets.push(Prisma.sql`description = ${plan.description.value}`);
  sets.push(Prisma.sql`updated_at = SYSUTCDATETIME()`);
  const n = await db.$executeRaw(Prisma.sql`UPDATE chat_project SET ${Prisma.join(sets, ', ')} WHERE id_project = ${idProject} AND archived = 0`);
  if (Number(n) !== 1) throw new ProjectAdminRejection('El proyecto cambió o se archivó mientras se aplicaba. Pida una vista previa nueva.');
}

export async function writeMemberChange(db: AdminDb, idProject: number, op: MemberOp, idActor: string): Promise<void> {
  let n: number;
  if (op.kind === 'insert') {
    n = await db.$executeRaw(Prisma.sql`
      INSERT INTO chat_project_member (id_project, id_user, role, added_by, added_at) VALUES (${idProject}, ${op.idUser}, ${op.role}, ${idActor}, SYSUTCDATETIME())
    `);
  } else if (op.kind === 'update') {
    n = await db.$executeRaw(Prisma.sql`
      UPDATE chat_project_member SET role = ${op.role} WHERE id_project = ${idProject} AND id_user = ${op.idUser} AND role <> ${'owner'}
    `);
  } else {
    n = await db.$executeRaw(Prisma.sql`
      DELETE FROM chat_project_member WHERE id_project = ${idProject} AND id_user = ${op.idUser} AND role <> ${'owner'}
    `);
  }
  if (Number(n) !== 1) throw new ProjectAdminRejection('Los miembros del proyecto cambiaron mientras se aplicaba. Pida una vista previa nueva.');
}

/** True when ANY owner of the project already has MAX_OWNED_PROJECTS open projects (not counting this one). */
export async function anyOwnerAtCap(db: AdminDb, idProject: number): Promise<boolean> {
  const rows = await db.$queryRaw<{ id_user: string }[]>(Prisma.sql`
    SELECT TOP 1 m.id_user FROM chat_project_member m
    WHERE m.id_project = ${idProject} AND m.role = ${'owner'} AND (
      SELECT COUNT(1) FROM chat_project p2
      INNER JOIN chat_project_member m2 ON m2.id_project = p2.id_project AND m2.id_user = m.id_user AND m2.role = ${'owner'}
      WHERE p2.archived = 0 AND p2.id_project <> ${idProject} AND (p2.status IS NULL OR p2.status NOT IN (${'finished'}, ${'cancelled'}))
    ) >= ${MAX_OWNED_PROJECTS}
  `);
  return rows.length > 0;
}

export async function findUserByEmail(db: AdminDb, email: string): Promise<TargetUser | null> {
  const mail = String(email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return null;
  const rows = await db.$queryRaw<{ id: string; name: string | null; email: string; isActive: boolean | number | null; role: string | null; has_module: number }[]>(Prisma.sql`
    SELECT TOP 1 u.id, u.name, u.email, u.isActive, u.role,
      CASE WHEN EXISTS (
        SELECT 1 FROM subprocess_user_company suc
        INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
        INNER JOIN subprocess s ON s.id_subprocess = suc.id_subprocess
        WHERE cu.id_user = u.id AND s.subprocess_url = ${PROJECTS_MODULE_URL}
      ) THEN 1 ELSE 0 END AS has_module
    FROM [user] u WHERE LOWER(LTRIM(RTRIM(u.email))) = ${mail}
  `);
  const u = rows[0];
  if (!u) return null;
  return { id: u.id, name: u.name, email: u.email, isActive: truthy(u.isActive), isSupplier: u.role === 'supplier', hasModule: truthy(u.has_module) };
}

export async function confirmationUsed(db: AdminDb, idProject: number, idMessage: number): Promise<boolean> {
  const rows = await db.$queryRaw<{ ok: number }[]>(Prisma.sql`
    SELECT TOP 1 1 AS ok FROM chat_project_event
    WHERE id_project = ${idProject} AND entity = ${'propuesta'} AND action = ${'admin_aplicar'} AND detail LIKE ${`%${confirmationMarker(idMessage)}%`}
  `);
  return rows.length > 0;
}

export async function insertAdminEvent(
  db: Pick<TxClient, '$executeRaw'>,
  e: { idProject: number; action: 'admin_aplicar' | 'admin_denegar'; detail: string; changes: Record<string, unknown> | null; idUser: string | null; idAgent: number | null }
): Promise<void> {
  await db.$executeRaw(Prisma.sql`
    INSERT INTO chat_project_event (id_project, entity, id_entity, action, detail, changes, id_user, id_agent, via, created_at)
    VALUES (${e.idProject}, ${'propuesta'}, ${null}, ${e.action}, ${e.detail.slice(0, 1000)}, ${e.changes ? JSON.stringify(e.changes) : null}, ${e.idUser}, ${e.idAgent}, ${'mcp'}, SYSUTCDATETIME())
  `);
}

/* ───────────────────────────── Presentation ───────────────────────────── */

export function describeDiff(diff: readonly FieldDiff[]): string {
  return diff.map((d) => `${d.label}: ${d.before} → ${d.after}`).join('; ');
}

export function healthLabel(h: ProjectHealth): string {
  return HEALTH_LABELS[h];
}

export { STATUS_LABELS, ROLE_LABELS };
