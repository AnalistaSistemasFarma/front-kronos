/**
 * Who acts on a general request, and what that person may do on it.
 *
 * The actor always comes from the session. The rules mirror the screens that offer each action:
 *  - manage (resolve, cancel, return, save): the "Editar / Cerrar Solicitud" button of view-request;
 *  - reopen a returned request: the "Reabrir solicitud" button of view-request;
 *  - close from the payments board: payments-scheduling, after deciding the payment task;
 *  - write a note or edit a form field: whoever takes part in the request or has it in one of the
 *    request lists;
 *  - attach a file: the same people, while the request is open or was closed a few minutes ago;
 *  - save a task: the "Actualizar" button of view-activities, the payments board and the
 *    authorizations inbox.
 *
 * Server code that closes or annotates requests on its own (SAPSEND, SAP executors, automatic close,
 * MCP server) writes through its own helpers and does not use these rules.
 */
import { sql } from '../mssqlPool';
import { resolveSessionUser } from '../chat/http';
import { canOpenRequestOutsideModule, type PoolLike } from '../pharmacovigilance/access';
import { isVigilanceModuleKey } from '../pharmacovigilance/constants';
import { isOpenTaskStatus } from '../request-general/workload';
import { TEAM_TASKS_NAME, TEAM_TASKS_URL } from '../request-general/teamTasksAccess';

const OPEN_STATUS = 1;
const RESOLVED_STATUS = 2;
const CANCELLED_STATUS = 3;
const RETURNED_STATUS = 7;

/** Files chosen with the task that closes the request can arrive just after the closing. */
export const ATTACHMENT_GRACE_MINUTES = 10;

const PAYMENT_BOARD_URL = '/process/working-capital/payments-scheduling';
const GENERAL_LIST_URL = '/process/request-general/general-requests';

export interface RequestRoles {
  isAdmin: boolean;
  isRequester: boolean;
  isAssignee: boolean;
  isProcessOwner: boolean;
  /** Assignee or executor of any task of the request. */
  hasTask: boolean;
  /** Configured in the flow for one of the tasks of the request. */
  isTaskCandidate: boolean;
  /** Can take an open authorization of the request that has no assignee yet. */
  isPoolAuthorizer: boolean;
  isLastExecutor: boolean;
  isViewer: boolean;
  isPreparer: boolean;
  isValidator: boolean;
  /** Has the "Solicitudes Generales" module, which lists every request. */
  hasGeneralList: boolean;
  /** Leader ("Ver tareas de mi equipo") of a person with a task in the request. */
  leadsTaskTeam: boolean;
  /** Has the payments board for the company and the request has a payment task. */
  isPaymentScheduler: boolean;
  /** Payment scheduler who resolved or rejected the payment task of the request. */
  decidedPayment: boolean;
}

export interface RequestContext {
  roles: RequestRoles;
  status: number | null;
  processCategoryId: number | null;
  isVigilance: boolean;
  /** Minutes since the request was resolved or cancelled; null when it is open. */
  minutesClosed: number | null;
}

export interface RequestChange {
  currentStatus: number | null;
  nextStatus: number | null;
  currentProcess: number | null;
  nextProcess: number | null;
}

export const MSG_NO_SESSION = 'No autorizado';
export const MSG_NOT_FOUND = 'Solicitud no encontrada';
export const MSG_CANNOT_UPDATE =
  'No tiene permiso para cambiar esta solicitud. Solo puede hacerlo el responsable de la solicitud o un administrador.';
export const MSG_CANNOT_NOTE =
  'No tiene permiso para agregar notas a esta solicitud. Solo pueden hacerlo las personas que participan en ella.';

export const MSG_CANNOT_EDIT_FIELDS =
  'No tiene permiso para cambiar los datos de esta solicitud. Solo pueden hacerlo las personas que participan en ella.';
export const MSG_CANNOT_ATTACH =
  'No tiene permiso para adjuntar archivos a esta solicitud. Solo pueden hacerlo las personas que participan en ella.';
export const MSG_ATTACH_CLOSED = 'La solicitud está cerrada; ya no admite archivos.';
export const MSG_TASK_NOT_FOUND = 'Tarea no encontrada';
export const MSG_CANNOT_UPDATE_TASK =
  'No tiene permiso para cambiar esta tarea. Solo puede hacerlo su responsable o un administrador.';

const grantSql = (condition: string) => `EXISTS (
      SELECT 1 FROM subprocess_user_company suc
      INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
      INNER JOIN subprocess s ON s.id_subprocess = suc.id_subprocess
      WHERE cu.id_user = @userId AND ${condition})`;

const flag = (condition: string, name: string) => `CASE WHEN ${condition} THEN 1 ELSE 0 END AS ${name}`;

const PAYMENT_GRANT = grantSql('cu.id_company = rg.id_company AND s.subprocess_url = @paymentUrl');
const PAYMENT_TASK = `SELECT 1 FROM task_request_general t
      INNER JOIN task_process_category tpc ON tpc.id = t.id_task
      WHERE t.id_request_general = rg.id AND tpc.task LIKE N'%Programación de Pago%'`;

/** One row per request with every role of @userId on it. */
export const REQUEST_ROLES_SQL = `
  SELECT rg.status_req,
    CASE WHEN rg.status_req IN (2, 3) THEN ISNULL(DATEDIFF(MINUTE, rg.date_resolution, GETDATE()), 2147483647) END AS minutes_closed,
    pcr.id_process_category, cr.module_key,
    ${flag(`EXISTS (SELECT 1 FROM [user] u WHERE u.id = @userId AND u.role IN ('admin', 'super_user'))`, 'isAdmin')},
    ${flag('rg.id_requester = @userId', 'isRequester')},
    ${flag('LTRIM(RTRIM(rg.id_assigned)) = @userId', 'isAssignee')},
    ${flag(`EXISTS (SELECT 1 FROM user_process_category_request_general o
      WHERE o.id_process_category = pcr.id_process_category AND o.id_user = @userId)`, 'isProcessOwner')},
    ${flag(`EXISTS (SELECT 1 FROM task_request_general t
      WHERE t.id_request_general = rg.id AND (t.id_assigned = @userId OR t.id_executor_final = @userId))`, 'hasTask')},
    ${flag(`EXISTS (SELECT 1 FROM task_request_general t
      INNER JOIN user_task_request_general ut ON ut.id_task = t.id_task
      WHERE t.id_request_general = rg.id AND ut.id_user = @userId)`, 'isTaskCandidate')},
    ${flag(`EXISTS (SELECT 1 FROM task_request_general t
      INNER JOIN task_process_category tpc ON tpc.id = t.id_task
      INNER JOIN user_types_authorization uta ON uta.type_authorization = tpc.type_authorization
      WHERE t.id_request_general = rg.id AND NULLIF(LTRIM(RTRIM(t.id_assigned)), '') IS NULL
        AND t.id_status NOT IN (2, 3) AND tpc.is_authorization = 1 AND uta.id_user = @userId)`, 'isPoolAuthorizer')},
    ${flag('rg.id_executor_final = @userId', 'isLastExecutor')},
    ${flag(`EXISTS (SELECT 1 FROM viewers_process_category v
      WHERE v.id_process_category = pcr.id_process_category AND v.id_viewer = @userId
        AND (ISNULL(v.scope_department, 0) = 0 OR EXISTS (
          SELECT 1 FROM department_user dv
          INNER JOIN department_user dr ON dr.id_department = dv.id_department
          WHERE dv.id_user = @userId AND dr.id_user = rg.id_requester)))`, 'isViewer')},
    ${flag(`EXISTS (SELECT 1 FROM preparers_process_category p
      WHERE p.id_process_category = pcr.id_process_category AND p.id_preparer = @userId)`, 'isPreparer')},
    ${flag(`EXISTS (SELECT 1 FROM validators_process_category vp
      WHERE vp.id_process_category = pcr.id_process_category AND vp.id_validator = @userId)`, 'isValidator')},
    ${flag(grantSql('s.subprocess_url = @generalUrl'), 'hasGeneralList')},
    ${flag(`${grantSql('(s.subprocess_url = @teamUrl OR s.subprocess = @teamName)')} AND EXISTS (
      SELECT 1 FROM task_request_general t
      INNER JOIN department_user dm ON dm.id_user = t.id_assigned
      INNER JOIN department_user dl ON dl.id_department = dm.id_department
      WHERE t.id_request_general = rg.id AND dl.id_user = @userId)`, 'leadsTaskTeam')},
    ${flag(`${PAYMENT_GRANT} AND EXISTS (${PAYMENT_TASK})`, 'isPaymentScheduler')},
    ${flag(`${PAYMENT_GRANT} AND EXISTS (${PAYMENT_TASK}
        AND t.id_status IN (2, 3) AND t.id_executor_final = @userId)`, 'decidedPayment')}
  FROM requests_general rg
  OUTER APPLY (
    SELECT TOP 1 x.id_process_category FROM process_category_request_general x
    WHERE x.id_request_general = rg.id ORDER BY x.id
  ) pcr
  LEFT JOIN process_category pc ON pc.id = pcr.id_process_category
  LEFT JOIN category_request cr ON cr.id = pc.id_category_request
  WHERE rg.id = @requestId`;

const ROLE_NAMES = [
  'isAdmin', 'isRequester', 'isAssignee', 'isProcessOwner', 'hasTask', 'isTaskCandidate', 'isPoolAuthorizer',
  'isLastExecutor', 'isViewer', 'isPreparer', 'isValidator', 'hasGeneralList', 'leadsTaskTeam',
  'isPaymentScheduler', 'decidedPayment',
] as const satisfies readonly (keyof RequestRoles)[];

const toNumber = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export async function loadRequestContext(pool: PoolLike, requestId: number, userId: string): Promise<RequestContext | null> {
  const request = pool.request();
  request.input('requestId', sql.Int, requestId);
  request.input('userId', sql.NVarChar(1000), userId);
  request.input('paymentUrl', sql.NVarChar(255), PAYMENT_BOARD_URL);
  request.input('generalUrl', sql.NVarChar(255), GENERAL_LIST_URL);
  request.input('teamUrl', sql.NVarChar(255), TEAM_TASKS_URL);
  request.input('teamName', sql.NVarChar(255), TEAM_TASKS_NAME);
  const row = (await request.query(REQUEST_ROLES_SQL)).recordset[0];
  if (!row) return null;
  const roles = Object.fromEntries(ROLE_NAMES.map((name) => [name, Number(row[name]) === 1])) as unknown as RequestRoles;
  return {
    roles,
    status: toNumber(row.status_req),
    processCategoryId: toNumber(row.id_process_category),
    isVigilance: isVigilanceModuleKey(row.module_key),
    minutesClosed: toNumber(row.minutes_closed),
  };
}

/** Pure rule: may this person save the change (resolve, cancel, return, reopen, move to another process)? */
export function canUpdateRequest(roles: RequestRoles, change: RequestChange): boolean {
  // The requester does not manage their own request because of an admin role, only as its owner.
  if (roles.isProcessOwner || roles.isAssignee || (roles.isAdmin && !roles.isRequester)) return true;

  if (change.nextProcess !== null && change.nextProcess !== change.currentProcess) return false;
  if (roles.isRequester && change.currentStatus === RETURNED_STATUS && change.nextStatus === OPEN_STATUS) return true;
  return roles.decidedPayment && (change.nextStatus === RESOLVED_STATUS || change.nextStatus === CANCELLED_STATUS);
}

/** Pure rule: does this person take part in the request (notes and form fields)? Vigilance requests are limited by their module. */
export function canAddRequestNote(roles: RequestRoles, isVigilance = false): boolean {
  return isVigilance || ROLE_NAMES.some((name) => roles[name]);
}

/** Pure rule: does the request still accept files? */
export function acceptsAttachments(minutesClosed: number | null): boolean {
  return minutesClosed === null || minutesClosed <= ATTACHMENT_GRACE_MINUTES;
}

export type RequestAction = { kind: 'update'; status: unknown; processCategory: unknown } | { kind: 'note' } | { kind: 'fields' }
  | { kind: 'attachment' };

const REFUSALS: Record<RequestAction['kind'], string> = {
  update: MSG_CANNOT_UPDATE,
  note: MSG_CANNOT_NOTE,
  fields: MSG_CANNOT_EDIT_FIELDS,
  attachment: MSG_CANNOT_ATTACH,
};

export type RequestActorResult =
  | { ok: true; userId: string; /** Process of the request before the action. It takes no part in the rule. */ processCategoryId?: number | null }
  | { ok: false; status: 400 | 401 | 403 | 404 | 409; error: string };

/**
 * Resolves the signed-in person and checks the action on the request.
 * `claimedUserId` is the id older clients still send: it is never used, only noted when it differs.
 */
export async function authorizeRequestAction(
  pool: PoolLike,
  params: { requestId: unknown; action: RequestAction; claimedUserId?: unknown }
): Promise<RequestActorResult> {
  const user = await resolveSessionUser();
  if (!user) return { ok: false, status: 401, error: MSG_NO_SESSION };

  const requestId = Number(params.requestId);
  if (!Number.isInteger(requestId) || requestId <= 0) return { ok: false, status: 400, error: 'Solicitud no válida' };

  const { action } = params;
  if (params.claimedUserId && String(params.claimedUserId) !== user.id) {
    console.warn('[request-actor] actor taken from the session', { action: action.kind, requestId, userId: user.id });
  }

  const context = await loadRequestContext(pool, requestId, user.id);
  if (!context) return { ok: false, status: 404, error: MSG_NOT_FOUND };

  const canOpen = !context.isVigilance || (await canOpenRequestOutsideModule(pool, user.email, requestId));
  const allowed =
    canOpen &&
    (action.kind !== 'update'
      ? canAddRequestNote(context.roles, context.isVigilance)
      : canUpdateRequest(context.roles, {
          currentStatus: context.status,
          nextStatus: toNumber(action.status),
          currentProcess: context.processCategoryId,
          // The route only changes the process when it receives a value.
          nextProcess: action.processCategory ? toNumber(action.processCategory) : null,
        }));
  if (allowed && action.kind === 'attachment' && !acceptsAttachments(context.minutesClosed)) {
    return { ok: false, status: 409, error: MSG_ATTACH_CLOSED };
  }
  if (allowed) return { ok: true, userId: user.id, processCategoryId: context.processCategoryId };

  console.warn('[request-actor] refused', {
    action: action.kind,
    requestId,
    userId: user.id,
    fromStatus: context.status,
    toStatus: action.kind === 'update' ? toNumber(action.status) : undefined,
  });
  return { ok: false, status: 403, error: REFUSALS[action.kind] };
}

export interface TaskRoles {
  isAuthorization: boolean;
  hasAssignee: boolean;
  isAssignee: boolean;
  isAdmin: boolean;
  /** Has the payments board for the company and this is the payment task. */
  isPaymentScheduler: boolean;
  /** Can take authorizations of this type. */
  isPoolAuthorizer: boolean;
}

/** One row per task with the roles of @userId on it. */
export const TASK_ROLES_SQL = `
  SELECT t.id_request_general, t.id_status,
    ${flag('tpc.is_authorization = 1', 'isAuthorization')},
    ${flag(`NULLIF(LTRIM(RTRIM(t.id_assigned)), '') IS NOT NULL`, 'hasAssignee')},
    ${flag('LTRIM(RTRIM(t.id_assigned)) = @userId', 'isAssignee')},
    ${flag(`EXISTS (SELECT 1 FROM [user] u WHERE u.id = @userId AND u.role IN ('admin', 'super_user'))`, 'isAdmin')},
    ${flag(`tpc.task LIKE N'%Programación de Pago%' AND ${PAYMENT_GRANT}`, 'isPaymentScheduler')},
    ${flag(`EXISTS (SELECT 1 FROM user_types_authorization uta
      WHERE uta.type_authorization = tpc.type_authorization AND uta.id_user = @userId)`, 'isPoolAuthorizer')}
  FROM task_request_general t
  INNER JOIN requests_general rg ON rg.id = t.id_request_general
  LEFT JOIN task_process_category tpc ON tpc.id = t.id_task
  WHERE t.id = @taskId`;

const TASK_ROLE_NAMES = [
  'isAuthorization', 'hasAssignee', 'isAssignee', 'isAdmin', 'isPaymentScheduler', 'isPoolAuthorizer',
] as const satisfies readonly (keyof TaskRoles)[];

/** Pure rule: may this person save the task with this status? */
export function canUpdateTask(roles: TaskRoles, nextStatus: number | null): boolean {
  if (roles.isAssignee) return true;
  const decides = nextStatus === RESOLVED_STATUS || nextStatus === CANCELLED_STATUS;
  if (roles.isAuthorization && decides) {
    // With an assignee, the route answers for it (authorizationDecisionBlock); without one, the pool of its type decides.
    return roles.hasAssignee || roles.isPoolAuthorizer;
  }
  return roles.isAdmin || (roles.isPaymentScheduler && decides);
}

/** Same as authorizeRequestAction, for one task of the request. */
export async function authorizeTaskUpdate(
  pool: PoolLike,
  params: { taskId: unknown; status: unknown; claimedUserId?: unknown }
): Promise<RequestActorResult> {
  const user = await resolveSessionUser();
  if (!user) return { ok: false, status: 401, error: MSG_NO_SESSION };

  const taskId = Number(params.taskId);
  if (!Number.isInteger(taskId) || taskId <= 0) return { ok: false, status: 400, error: 'Tarea no válida' };
  if (params.claimedUserId && String(params.claimedUserId) !== user.id) {
    console.warn('[request-actor] actor taken from the session', { action: 'task', taskId, userId: user.id });
  }

  const request = pool.request();
  request.input('taskId', sql.Int, taskId);
  request.input('userId', sql.NVarChar(1000), user.id);
  request.input('paymentUrl', sql.NVarChar(255), PAYMENT_BOARD_URL);
  const row = (await request.query(TASK_ROLES_SQL)).recordset[0];
  if (!row) return { ok: false, status: 404, error: MSG_TASK_NOT_FOUND };

  const roles = Object.fromEntries(TASK_ROLE_NAMES.map((name) => [name, Number(row[name]) === 1])) as unknown as TaskRoles;
  const nextStatus = toNumber(params.status);
  if (canUpdateTask(roles, nextStatus)) return { ok: true, userId: user.id };

  console.warn('[request-actor] refused', {
    action: 'task',
    taskId,
    requestId: toNumber(row.id_request_general),
    userId: user.id,
    fromStatus: toNumber(row.id_status),
    toStatus: nextStatus,
  });
  return { ok: false, status: 403, error: MSG_CANNOT_UPDATE_TASK };
}

/** Is this an open authorization assigned to the signed-in person? */
export function isOwnOpenAuthorization(
  task: { is_authorization?: unknown; id_assigned?: unknown; id_status?: unknown },
  sessionUserId: unknown
): boolean {
  const me = String(sessionUserId ?? '').trim();
  return (
    me !== '' &&
    Number(task.is_authorization) === 1 &&
    isOpenTaskStatus(Number(task.id_status)) &&
    String(task.id_assigned ?? '').trim() === me
  );
}
