import 'server-only';
import sql from 'mssql';
import { buildAppUrl } from '../notificationEvents.js';
import { createAndSendNotifications } from '../notifications.js';
import { fireAndForgetOrionDocumentEvent, isMissingTableError } from './documentEvents';
import { getOrionDocumentFromBag, setOrionDocumentInBag } from './formValue';
import {
  approvalsForCorrectedVersion,
  autoApproveSubmitter,
  buildPendingApprovals,
  completedApprovals,
  SELF_REVIEW_COMMENT,
  currentPendingApproval,
  editableValidatorPool,
  editReviewValidators,
  isOrionReadyForSigning,
  keepWordApprovalForNewVersion,
  orderDocumentValidators,
  previousReviewValidatorIds,
  type OrionReviewValidator,
} from './reviewState';
import {
  assertUserIsOrionDocumentPreparer,
  buildNextVersionBaseState,
  getRequestOrionContext,
  insertRequestNote,
  isOrionRequestWorkflowLocked,
  loadOrionFormBagEnsured,
  replaceSynerlinkAttachmentContent,
  upsertOrionFormBag,
  userIsOrionFlowSignatureResponsible,
  userCanManageOrionRequest,
} from './service';
import { buildOrionReviewResolution } from './signerAuthMarkers';
import { isRequestClosedForOrion } from './internalTasks';
import type { OrionReviewState, OrionSignatureState } from './types';
import { nextOrionSubversionLabel, resolveOrionVersionLabel } from './versionLabel';
import { brandText } from '../brand/config';

type SqlPool = import('mssql').ConnectionPool;

export const ORION_REVIEW_AUTH_TYPE_NAME = 'Validación de documento';
const REVIEW_TASK_NAME = 'Validar documento';

export type OrionReviewActor = {
  userId: string;
  email: string;
  name?: string | null;
};

function normalizeEmail(email?: string | null): string {
  return String(email || '').trim().toLowerCase();
}

function httpError(message: string, status: number): Error {
  return Object.assign(new Error(message), { status });
}

/**
 * Personas validadoras del flujo (Administración de flujo). Es solo el grupo habilitado:
 * el orden lo define el preparador por documento al enviarlo a validación.
 * Tabla sin migrar = sin validadores.
 */
export async function listRequestValidators(
  pool: SqlPool,
  requestId: number
): Promise<OrionReviewValidator[]> {
  try {
    const result = await pool
      .request()
      .input('id', sql.Int, requestId)
      .query(`
        SELECT DISTINCT v.id_validator, u.email, u.name
        FROM validators_process_category v
        INNER JOIN process_category_request_general pcr
          ON pcr.id_process_category = v.id_process_category
        LEFT JOIN [user] u ON CAST(u.id AS NVARCHAR(1000)) = v.id_validator
        WHERE pcr.id_request_general = @id
      `);
    return result.recordset
      .filter((row) => normalizeEmail(row.email))
      .sort((a, b) => String(a.name || a.email).localeCompare(String(b.name || b.email), 'es'))
      .map((row, index) => ({
        userId: String(row.id_validator),
        email: normalizeEmail(row.email),
        name: row.name ?? null,
        jobTitle: null,
        order: index + 1,
      }));
  } catch (err) {
    if (isMissingTableError(err)) return [];
    throw err;
  }
}

/** Validadores elegidos para el documento, en el orden indicado por el preparador. */
function resolveDocumentValidators(
  flowValidators: OrionReviewValidator[],
  selectedUserIds: unknown
): OrionReviewValidator[] {
  if (flowValidators.length === 0) {
    throw httpError('Este flujo no tiene validadores configurados.', 422);
  }
  const { validators, unknownIds } = orderDocumentValidators(flowValidators, selectedUserIds);
  if (unknownIds.length > 0) {
    throw httpError(
      'Uno de los validadores elegidos ya no está habilitado en el flujo. Recargue y vuelva a elegir.',
      422
    );
  }
  if (validators.length === 0) {
    throw httpError('Elija al menos un validador y el orden en que debe aprobar el documento.', 400);
  }
  return validators;
}

export async function flowHasOrionValidators(pool: SqlPool, requestId: number): Promise<boolean> {
  return (await listRequestValidators(pool, requestId)).length > 0;
}

/** Con validadores en el flujo, no se prepara ni se envía a firma sin la aprobación final. */
export async function assertOrionReviewApprovedForSigning(
  pool: SqlPool,
  params: { requestId: number; state: OrionSignatureState }
): Promise<void> {
  const hasValidators = await flowHasOrionValidators(pool, params.requestId);
  if (isOrionReadyForSigning(params.state, hasValidators)) return;
  const status = params.state.review?.status;
  const message =
    status === 'EN_VALIDACION'
      ? 'El documento está en validación. Podrá prepararlo para firma cuando lo apruebe el último validador.'
      : status === 'DEVUELTO_CORRECCION'
        ? 'El documento fue devuelto para corrección. Suba la versión corregida para reiniciar la validación.'
        : 'Este flujo requiere validación antes de firmar. Envíe el documento a validación.';
  throw httpError(message, 422);
}

async function ensureReviewAuthTypeId(pool: SqlPool): Promise<number | null> {
  const found = await pool
    .request()
    .input('name', sql.NVarChar(255), ORION_REVIEW_AUTH_TYPE_NAME)
    .query(`SELECT TOP 1 id FROM types_authorization WHERE type_authorization = @name ORDER BY id`);
  const existing = Number(found.recordset[0]?.id);
  if (Number.isInteger(existing) && existing > 0) return existing;
  const inserted = await pool
    .request()
    .input('name', sql.NVarChar(255), ORION_REVIEW_AUTH_TYPE_NAME)
    .query(`INSERT INTO types_authorization (type_authorization) OUTPUT INSERTED.id VALUES (@name)`);
  const id = Number(inserted.recordset[0]?.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * Plantilla de tarea "Validar documento" del flujo. Queda inactiva a propósito:
 * así la creación de solicitudes no la instancia; solo la abre este servicio.
 */
async function ensureReviewTaskTemplateId(pool: SqlPool, requestId: number): Promise<number> {
  const pc = await pool
    .request()
    .input('id', sql.Int, requestId)
    .query(`
      SELECT TOP 1 id_process_category
      FROM process_category_request_general
      WHERE id_request_general = @id
      ORDER BY id
    `);
  const processId = Number(pc.recordset[0]?.id_process_category);
  if (!Number.isInteger(processId) || processId <= 0) {
    throw httpError('La solicitud no tiene flujo asociado', 422);
  }
  const typeId = await ensureReviewAuthTypeId(pool);
  if (!typeId) throw httpError('No se pudo crear el tipo de autorización de validación', 500);

  const existing = await pool
    .request()
    .input('pc', sql.Int, processId)
    .input('typeId', sql.Int, typeId)
    .query(`
      SELECT TOP 1 id FROM task_process_category
      WHERE id_process_category = @pc AND is_authorization = 1 AND type_authorization = @typeId
      ORDER BY id
    `);
  const found = Number(existing.recordset[0]?.id);
  if (Number.isInteger(found) && found > 0) return found;

  const inserted = await pool
    .request()
    .input('task', sql.NVarChar(1000), REVIEW_TASK_NAME)
    .input('pc', sql.Int, processId)
    .input('typeId', sql.Int, typeId)
    .query(`
      INSERT INTO task_process_category
        (task, id_process_category, active, cost, is_sequential, display_order, is_authorization, type_authorization)
      OUTPUT INSERTED.id
      VALUES (@task, @pc, 0, 0, 0, 905, 1, @typeId)
    `);
  const id = Number(inserted.recordset[0]?.id);
  if (!Number.isInteger(id) || id <= 0) {
    throw httpError('No se pudo crear la tarea de validación', 500);
  }
  return id;
}

export async function openReviewTask(
  pool: SqlPool,
  params: {
    requestId: number;
    fileId: string;
    fileName?: string | null;
    review: OrionReviewState;
    subject?: string | null;
    /** false = solo crea la tarea; quien llama le manda su propio aviso (sin duplicar). */
    notify?: boolean;
  }
): Promise<void> {
  const pending = currentPendingApproval(params.review);
  if (!pending?.userId) return;
  if (await isRequestClosedForOrion(pool, params.requestId)) return;
  const templateId = await ensureReviewTaskTemplateId(pool, params.requestId);
  const needle = `[orionReviewFile:${params.fileId}]`;

  const open = await pool
    .request()
    .input('id_request', sql.Int, params.requestId)
    .input('id_task', sql.Int, templateId)
    .input('id_user', sql.NVarChar(255), pending.userId)
    .input('needle', sql.NVarChar(500), needle)
    .query(`
      SELECT TOP 1 id FROM task_request_general
      WHERE id_request_general = @id_request AND id_task = @id_task AND id_assigned = @id_user
        AND id_status NOT IN (2, 3)
        AND CHARINDEX(@needle, ISNULL(resolution, N'')) > 0
    `);
  if (open.recordset[0]?.id) return;

  const resolution = buildOrionReviewResolution({
    fileId: params.fileId,
    fileName: params.fileName,
    versionLabel: params.review.versionLabel,
    step: pending.order,
    totalSteps: params.review.approvals.length,
  });
  // Una tarea por persona y documento: si ya tuvo una (cerrada en una ronda anterior), se
  // reactiva esa misma en vez de crear otra por cada versión o ronda.
  const reopened = await pool
    .request()
    .input('id_request', sql.Int, params.requestId)
    .input('id_task', sql.Int, templateId)
    .input('id_user', sql.NVarChar(255), pending.userId)
    .input('needle', sql.NVarChar(500), needle)
    .input('resolution', sql.NVarChar(sql.MAX), resolution)
    .query(`
      UPDATE task_request_general
      SET id_status = 4,
          end_date = NULL,
          date_resolution = NULL,
          id_executor_final = NULL,
          resolution = @resolution
      OUTPUT INSERTED.id
      WHERE id = (
        SELECT TOP 1 id FROM task_request_general
        WHERE id_request_general = @id_request AND id_task = @id_task AND id_assigned = @id_user
          AND id_status IN (2, 3)
          AND CHARINDEX(@needle, ISNULL(resolution, N'')) > 0
        ORDER BY id DESC
      )
    `);
  let taskId = reopened.recordset[0]?.id;
  if (!taskId) {
    const inserted = await pool
      .request()
      .input('id_request', sql.Int, params.requestId)
      .input('id_task', sql.Int, templateId)
      .input('id_user', sql.NVarChar(255), pending.userId)
      .input('resolution', sql.NVarChar(sql.MAX), resolution)
      .query(`
        INSERT INTO task_request_general (id_request_general, id_task, id_status, id_assigned, resolution)
        OUTPUT INSERTED.id
        VALUES (@id_request, @id_task, 4, @id_user, @resolution)
      `);
    taskId = inserted.recordset[0]?.id;
  }
  if (!taskId || params.notify === false) return;

  const docLabel = String(params.fileName || '').trim();
  void createAndSendNotifications([pending.email], {
    title: docLabel ? `Validar: ${docLabel}` : brandText('Validar documento · SynerLink'),
    body: [
      `Solicitud #${params.requestId}`,
      docLabel ? `Documento: ${docLabel}` : null,
      params.review.versionLabel ? `Versión ${params.review.versionLabel}` : null,
      `Paso ${pending.order} de ${params.review.approvals.length}`,
      params.subject ? String(params.subject) : null,
    ]
      .filter(Boolean)
      .join(' · '),
    // Un Word se valida en su tablero (ver, marcar, comentar y aprobar): la notificación lleva directo ahí.
    url: buildAppUrl(
      /\.docx$/i.test(docLabel)
        ? `/process/request-general/draft-board?${new URLSearchParams({
            requestId: String(params.requestId),
            fileId: params.fileId,
          }).toString()}`
        : `/process/authorization?highlight=${encodeURIComponent(String(taskId))}&orionReviewFileId=${encodeURIComponent(params.fileId)}`
    ),
    tag: `orion-review-${taskId}`,
  }).catch((err: unknown) => console.warn('[orion/review] Notificación falló:', err));
}

/** Cierra las tareas de validación abiertas del archivo (todas o solo las de un usuario). */
export async function closeReviewTasks(
  pool: SqlPool,
  params: {
    requestId: number;
    fileId: string;
    status: 2 | 3;
    note: string;
    executorId: string;
    onlyUserId?: string | null;
  }
): Promise<void> {
  await pool
    .request()
    .input('id_request', sql.Int, params.requestId)
    .input('needle', sql.NVarChar(500), `[orionReviewFile:${params.fileId}]`)
    .input('status', sql.Int, params.status)
    .input('note', sql.NVarChar(1000), params.note)
    .input('executor', sql.NVarChar(255), params.executorId)
    .input('only_user', sql.NVarChar(255), params.onlyUserId ?? null)
    .query(`
      UPDATE task_request_general
      SET id_status = @status,
          start_date = COALESCE(start_date, GETDATE()),
          end_date = GETDATE(),
          date_resolution = GETDATE(),
          id_executor_final = @executor,
          resolution = CONCAT(ISNULL(resolution, N''), N' · ', @note)
      WHERE id_request_general = @id_request
        AND id_status NOT IN (2, 3)
        AND CHARINDEX(N'[orionReview]', ISNULL(resolution, N'')) > 0
        AND CHARINDEX(@needle, ISNULL(resolution, N'')) > 0
        AND (@only_user IS NULL OR id_assigned = @only_user)
    `);
}

async function notifyEmails(
  emails: Array<string | null | undefined>,
  payload: { title: string; body: string; url: string; tag: string }
): Promise<void> {
  const list = [...new Set(emails.map(normalizeEmail).filter(Boolean))];
  if (list.length === 0) return;
  await createAndSendNotifications(list, payload).catch((err: unknown) =>
    console.warn('[orion/review] Notificación falló:', err)
  );
}

async function assertCanSubmit(
  pool: SqlPool,
  requestId: number,
  actor: OrionReviewActor,
  isAdmin: boolean
): Promise<void> {
  if (isAdmin) return;
  await assertUserIsOrionDocumentPreparer(pool, {
    requestId,
    userId: actor.userId,
    userEmail: actor.email,
  });
}

/**
 * Leader of the flow of the request (user_process_category_request_general, the owner of the
 * process). Changes the validators of a document without being its preparer (2026-12-28).
 */
export async function userLeadsRequestFlow(pool: SqlPool, requestId: number, userId: string): Promise<boolean> {
  const id = String(userId || '').trim();
  if (!id || !Number.isInteger(requestId) || requestId <= 0) return false;
  const result = await pool
    .request()
    .input('requestId', sql.Int, requestId)
    .input('userId', sql.NVarChar(1000), id)
    .query(`
      SELECT TOP 1 1 AS ok
      FROM process_category_request_general pcr
      INNER JOIN user_process_category_request_general o ON o.id_process_category = pcr.id_process_category
      WHERE pcr.id_request_general = @requestId AND o.id_user = @userId
    `);
  return Boolean(result.recordset[0]);
}

const SIGNING_STATUSES = ['PENDIENTE_FIRMA', 'EN_PROCESO', 'FIRMADO'];

/** The PDF has a list of validators that can still change: sent to validation and not in signing. */
function canEditPdfValidatorsIn(state: OrionSignatureState): boolean {
  const review = state.review;
  return (
    Boolean(review && review.status !== 'SIN_VALIDACION' && review.approvals.length > 0) &&
    !state.skipValidation &&
    !SIGNING_STATUSES.includes(String(state.status || '').toUpperCase())
  );
}

export type OrionReviewInfo = {
  hasValidators: boolean;
  validators: OrionReviewValidator[];
  review: OrionReviewState | null;
  versionLabel: string;
  /** El preparador marcó este documento "Sin validación". */
  skipValidation: boolean;
  /** Puede cambiar el interruptor Con / Sin validación (aún no empezó validación ni firma). */
  canToggleValidation: boolean;
  canSubmit: boolean;
  canDecide: boolean;
  canUploadCorrection: boolean;
  /** Preparer or leader of the flow: change the validators, in validation or already approved. */
  canEditValidators: boolean;
  readyForSigning: boolean;
  /** Usuario de la sesión: si se elige como validador, su paso queda aprobado al enviar. */
  currentUserId: string | null;
};

export async function getOrionReviewInfo(
  pool: SqlPool,
  params: {
    requestId: number;
    fileId: string;
    actor: OrionReviewActor | null;
    isAdmin: boolean;
  }
): Promise<OrionReviewInfo> {
  const actorUserId = params.isAdmin ? null : params.actor?.userId || null;
  const [validators, loaded, canPrepare, isFlowPreparer, isFlowLeader, workflowLocked] = await Promise.all([
    listRequestValidators(pool, params.requestId),
    loadOrionFormBagEnsured(pool, params.requestId),
    actorUserId
      ? userCanManageOrionRequest(pool, params.requestId, actorUserId, false)
      : Promise.resolve(false),
    actorUserId
      ? userIsOrionFlowSignatureResponsible(pool, params.requestId, actorUserId)
      : Promise.resolve(false),
    actorUserId ? userLeadsRequestFlow(pool, params.requestId, actorUserId) : Promise.resolve(false),
    isOrionRequestWorkflowLocked(pool, params.requestId),
  ]);
  const state = getOrionDocumentFromBag(loaded.bag, params.fileId);
  const review = state.review ?? null;
  const hasValidators = validators.length > 0;
  const me = normalizeEmail(params.actor?.email);
  const pending = currentPendingApproval(review);
  const statusUpper = String(state.status || '').toUpperCase();
  const isPreparer = params.isAdmin || (canPrepare && isFlowPreparer);

  const inSigning = ['PENDIENTE_FIRMA', 'EN_PROCESO', 'FIRMADO'].includes(statusUpper);
  const returnedBySigner = statusUpper === 'DEVUELTO';
  const skipValidation = Boolean(state.skipValidation);
  const reviewNotStarted = !review || review.status === 'SIN_VALIDACION';

  return {
    hasValidators,
    validators,
    review,
    versionLabel: resolveOrionVersionLabel(state.versionLabel),
    skipValidation,
    canToggleValidation: hasValidators && isPreparer && !inSigning && reviewNotStarted,
    canSubmit: hasValidators && !skipValidation && isPreparer && !inSigning && reviewNotStarted,
    canDecide: Boolean(pending && me && normalizeEmail(pending.email) === me),
    canUploadCorrection:
      isPreparer &&
      (review?.status === 'DEVUELTO_CORRECCION' ||
        (returnedBySigner && (!hasValidators || skipValidation))),
    canEditValidators: (isPreparer || isFlowLeader) && !workflowLocked && canEditPdfValidatorsIn(state),
    readyForSigning: isOrionReadyForSigning(state, hasValidators),
    currentUserId: params.actor?.userId ?? null,
  };
}

export async function submitOrionReview(
  pool: SqlPool,
  params: {
    requestId: number;
    fileId: string;
    fileName?: string | null;
    /** Validadores elegidos para este documento, en orden de aprobación. */
    validatorIds: unknown;
    actor: OrionReviewActor;
    isAdmin: boolean;
  }
): Promise<{ state: OrionSignatureState; documents: Record<string, OrionSignatureState> }> {
  await assertCanSubmit(pool, params.requestId, params.actor, params.isAdmin);
  const validators = resolveDocumentValidators(
    await listRequestValidators(pool, params.requestId),
    params.validatorIds
  );

  const loaded = await loadOrionFormBagEnsured(pool, params.requestId);
  const current = getOrionDocumentFromBag(loaded.bag, params.fileId);
  if (current.review && current.review.status !== 'SIN_VALIDACION') {
    throw httpError(
      current.review.status === 'DEVUELTO_CORRECCION'
        ? 'El documento fue devuelto: suba la versión corregida para reiniciar la validación.'
        : 'El documento ya está en validación o aprobado.',
      409
    );
  }
  const statusUpper = String(current.status || '').toUpperCase();
  if (['PENDIENTE_FIRMA', 'EN_PROCESO', 'FIRMADO'].includes(statusUpper)) {
    throw httpError('El documento ya está en firma; no se puede enviar a validación.', 409);
  }

  const versionLabel = resolveOrionVersionLabel(current.versionLabel);
  const now = new Date().toISOString();
  // La preparadora que también valida queda aprobada al enviar (sin tarea para sí misma).
  const review = autoApproveSubmitter(
    {
      status: 'EN_VALIDACION',
      approvals: buildPendingApprovals(validators),
      versionLabel,
      submittedAt: now,
      submittedBy: normalizeEmail(params.actor.email),
      approvedAt: null,
      returnReason: null,
      returnedBy: null,
      returnedAt: null,
      round: (current.review?.round ?? 0) + 1,
    },
    params.actor,
    now
  );
  const state: OrionSignatureState = {
    ...current,
    fileName: params.fileName ?? current.fileName ?? null,
    signatureIntent: 'sign',
    versionLabel,
    review,
    skipValidation: false,
  };
  const bag = setOrionDocumentInBag(loaded.bag, params.fileId, state);
  await upsertOrionFormBag(pool, params.requestId, loaded.field.id_form_field, bag);

  const ctx = await getRequestOrionContext(pool, params.requestId);
  await openReviewTask(pool, {
    requestId: params.requestId,
    fileId: params.fileId,
    fileName: state.fileName,
    review,
    subject: ctx?.subject_request ?? null,
  });
  fireAndForgetOrionDocumentEvent(pool, {
    requestId: params.requestId,
    fileId: params.fileId,
    orionDocumentId: current.orionDocumentId ?? null,
    versionLabel,
    eventType: 'ENVIADO_VALIDACION',
    actorEmail: params.actor.email,
    actorName: params.actor.name ?? null,
    detail: review.approvals.map((a) => `${a.order}. ${a.name || a.email}`).join(' · '),
  });
  recordSelfReviewEvents(pool, {
    requestId: params.requestId,
    fileId: params.fileId,
    orionDocumentId: current.orionDocumentId ?? null,
    versionLabel,
    review,
    actor: params.actor,
  });

  return { state: getOrionDocumentFromBag(bag, params.fileId), documents: bag.documents };
}

/**
 * The preparer or the leader of the flow changes the validators of a PDF in validation, returned or
 * already approved (2026-12-28, Juan Fonseca). Whoever stays keeps the decision and is not notified.
 * The PDF is validated in order, so whoever enters gets the task and the notice on their turn: at
 * once when the PDF was already approved.
 */
export async function editOrionReviewValidators(
  pool: SqlPool,
  params: { requestId: number; fileId: string; validatorIds: unknown; actor: OrionReviewActor; isAdmin: boolean }
): Promise<{ state: OrionSignatureState; documents: Record<string, OrionSignatureState> }> {
  if (!(await userLeadsRequestFlow(pool, params.requestId, params.actor.userId))) {
    await assertCanSubmit(pool, params.requestId, params.actor, params.isAdmin);
  }
  if (await isOrionRequestWorkflowLocked(pool, params.requestId)) {
    throw httpError('La solicitud está cerrada; el documento ya no se puede modificar.', 403);
  }
  const flowValidators = await listRequestValidators(pool, params.requestId);
  const loaded = await loadOrionFormBagEnsured(pool, params.requestId);
  const current = getOrionDocumentFromBag(loaded.bag, params.fileId);
  const before = current.review;
  if (!before || !canEditPdfValidatorsIn(current)) {
    throw httpError('Los validadores se cambian después de enviar el documento a validación y antes de enviarlo a firma.', 409);
  }
  const validators = resolveDocumentValidators(editableValidatorPool(flowValidators, before), params.validatorIds);
  const { review, added, removed } = editReviewValidators(before, validators, new Date().toISOString());

  const state: OrionSignatureState = { ...current, review };
  const bag = setOrionDocumentInBag(loaded.bag, params.fileId, state);
  await upsertOrionFormBag(pool, params.requestId, loaded.field.id_form_field, bag);

  const who = params.actor.name || params.actor.email;
  // Whoever left, or lost the turn because someone was placed first, has no open task any more.
  const turnBefore = currentPendingApproval(before);
  const turnAfter = currentPendingApproval(review);
  if (turnBefore?.userId && turnBefore.userId !== turnAfter?.userId) {
    await closeReviewTasks(pool, {
      requestId: params.requestId,
      fileId: params.fileId,
      status: 3,
      note: `Validadores cambiados por ${who}`,
      executorId: params.actor.userId,
      onlyUserId: turnBefore.userId,
    });
  }
  const names = (list: Array<{ name?: string | null; email: string }>) => list.map((a) => a.name || a.email).join(', ');
  const parts = [
    added.length ? `agregó a ${names(added)}` : null,
    removed.length ? `quitó a ${names(removed)}` : null,
  ].filter(Boolean);
  const docLabel = state.fileName || 'documento';
  if (parts.length) {
    try {
      await insertRequestNote(
        pool,
        params.requestId,
        `${who} cambió los validadores de ${docLabel}: ${parts.join(' y ')}.`,
        params.actor.userId
      );
    } catch (err) {
      console.warn('[orion/review] nota de cambio de validadores:', err);
    }
  }

  const ctx = await getRequestOrionContext(pool, params.requestId);
  const eventBase = {
    requestId: params.requestId,
    fileId: params.fileId,
    orionDocumentId: current.orionDocumentId ?? null,
    versionLabel: resolveOrionVersionLabel(review.versionLabel ?? current.versionLabel),
    actorEmail: params.actor.email,
    actorName: params.actor.name ?? null,
  };
  if (added.length > 0 && review.status === 'EN_VALIDACION') {
    fireAndForgetOrionDocumentEvent(pool, {
      ...eventBase,
      eventType: 'ENVIADO_VALIDACION',
      detail: `Validador agregado: ${names(added)}`,
    });
  }
  if (review.status === 'APROBADO' && before.status !== 'APROBADO') {
    fireAndForgetOrionDocumentEvent(pool, {
      ...eventBase,
      eventType: 'APROBADO_PARA_FIRMA',
      detail: names(completedApprovals(review)),
    });
    void notifyEmails([review.submittedBy, ctx?.requester_email], {
      title: `Aprobado para firma: ${docLabel}`,
      body: `Solicitud #${params.requestId} · Ya puede preparar el documento, ubicar el visto bueno de los validadores y asignar firmantes.`,
      url: buildAppUrl(`/process/request-general/view-request?id=${params.requestId}`),
      tag: `orion-review-approved-${params.requestId}-${params.fileId}`,
    });
  }
  // Same turn as before: nothing to open, and nobody already on the list hears about the change.
  if (turnAfter && turnAfter.userId !== turnBefore?.userId) {
    await openReviewTask(pool, {
      requestId: params.requestId,
      fileId: params.fileId,
      fileName: state.fileName,
      review,
      subject: ctx?.subject_request ?? null,
    });
  }

  return { state: getOrionDocumentFromBag(bag, params.fileId), documents: bag.documents };
}

/** Hoja de vida: el paso que la preparadora validó al enviar y, si fue el último, la aprobación. */
function recordSelfReviewEvents(
  pool: SqlPool,
  params: {
    requestId: number;
    fileId: string;
    orionDocumentId: string | null;
    versionLabel: string;
    review: OrionReviewState;
    actor: OrionReviewActor;
  }
): void {
  const own = params.review.approvals.filter(
    (a) => a.decision === 'APROBADO' && a.comment === SELF_REVIEW_COMMENT
  );
  if (own.length === 0) return;
  const base = {
    requestId: params.requestId,
    fileId: params.fileId,
    orionDocumentId: params.orionDocumentId,
    versionLabel: params.versionLabel,
    actorEmail: params.actor.email,
    actorName: params.actor.name ?? null,
  };
  for (const a of own) {
    fireAndForgetOrionDocumentEvent(pool, {
      ...base,
      eventType: 'VALIDACION_APROBADA',
      detail: `Paso ${a.order}/${params.review.approvals.length} · ${SELF_REVIEW_COMMENT}`,
    });
  }
  if (params.review.status === 'APROBADO') {
    fireAndForgetOrionDocumentEvent(pool, {
      ...base,
      eventType: 'APROBADO_PARA_FIRMA',
      detail: completedApprovals(params.review)
        .map((a) => a.name || a.email)
        .join(', '),
    });
  }
}

/**
 * Interruptor Con / Sin validación de UN documento. Solo el preparador y solo antes de que
 * empiece la validación o la firma; "Sin validación" deja prepararlo y enviarlo a firma directo.
 */
export async function setOrionReviewMode(
  pool: SqlPool,
  params: {
    requestId: number;
    fileId: string;
    fileName?: string | null;
    skipValidation: boolean;
    actor: OrionReviewActor;
    isAdmin: boolean;
  }
): Promise<{ state: OrionSignatureState; documents: Record<string, OrionSignatureState> }> {
  await assertCanSubmit(pool, params.requestId, params.actor, params.isAdmin);
  if (!(await flowHasOrionValidators(pool, params.requestId))) {
    throw httpError('Este flujo no tiene validadores: el documento ya va directo a firma.', 409);
  }
  const loaded = await loadOrionFormBagEnsured(pool, params.requestId);
  const current = getOrionDocumentFromBag(loaded.bag, params.fileId);
  if (current.review && current.review.status !== 'SIN_VALIDACION') {
    throw httpError('La validación de este documento ya empezó; no se puede cambiar.', 409);
  }
  const statusUpper = String(current.status || '').toUpperCase();
  if (['PENDIENTE_FIRMA', 'EN_PROCESO', 'FIRMADO'].includes(statusUpper)) {
    throw httpError('El documento ya está en firma; no se puede cambiar la validación.', 409);
  }

  const state: OrionSignatureState = {
    ...current,
    fileName: params.fileName ?? current.fileName ?? null,
    skipValidation: params.skipValidation,
  };
  const bag = setOrionDocumentInBag(loaded.bag, params.fileId, state);
  await upsertOrionFormBag(pool, params.requestId, loaded.field.id_form_field, bag);

  const docLabel = state.fileName || 'documento';
  try {
    await insertRequestNote(
      pool,
      params.requestId,
      `${docLabel}: ${params.skipValidation ? 'sin validación (va directo a firma)' : 'con validación'} — por ${params.actor.name || params.actor.email}`,
      params.actor.userId
    );
  } catch (err) {
    console.warn('[orion/review] nota de modo de validación:', err);
  }

  return { state: getOrionDocumentFromBag(bag, params.fileId), documents: bag.documents };
}

export async function decideOrionReview(
  pool: SqlPool,
  params: {
    requestId: number;
    fileId: string;
    actor: OrionReviewActor;
    decision: 'APROBADO' | 'DEVUELTO';
    comment?: string | null;
  }
): Promise<{ state: OrionSignatureState; documents: Record<string, OrionSignatureState> }> {
  const loaded = await loadOrionFormBagEnsured(pool, params.requestId);
  const current = getOrionDocumentFromBag(loaded.bag, params.fileId);
  const review = current.review;
  const pending = currentPendingApproval(review);
  if (!review || !pending) {
    throw httpError('El documento no está esperando validación.', 409);
  }
  if (normalizeEmail(pending.email) !== normalizeEmail(params.actor.email)) {
    throw httpError('Solo el validador en turno puede aprobar o devolver este documento.', 403);
  }
  const comment = String(params.comment || '').trim();
  if (params.decision === 'DEVUELTO' && comment.length < 3) {
    throw httpError('Indique el motivo de la devolución (mín. 3 caracteres).', 400);
  }

  const now = new Date().toISOString();
  const approvals = review.approvals.map((a) =>
    a.order === pending.order
      ? {
          ...a,
          decision: params.decision,
          decidedAt: now,
          comment: comment || null,
          name: a.name || params.actor.name || null,
        }
      : a
  );
  const versionLabel = resolveOrionVersionLabel(review.versionLabel ?? current.versionLabel);
  const ctx = await getRequestOrionContext(pool, params.requestId);
  const docLabel = current.fileName || 'Documento';
  const eventBase = {
    requestId: params.requestId,
    fileId: params.fileId,
    orionDocumentId: current.orionDocumentId ?? null,
    versionLabel,
    actorEmail: params.actor.email,
    actorName: params.actor.name ?? null,
  };

  let nextReview: OrionReviewState;
  let nextState: OrionSignatureState;

  if (params.decision === 'DEVUELTO') {
    nextReview = {
      ...review,
      approvals,
      status: 'DEVUELTO_CORRECCION',
      returnReason: comment,
      returnedBy: normalizeEmail(params.actor.email),
      returnedAt: now,
    };
    nextState = { ...current, review: nextReview };
    await closeReviewTasks(pool, {
      requestId: params.requestId,
      fileId: params.fileId,
      status: 3,
      note: `Devuelto para corrección: ${comment}`,
      executorId: params.actor.userId,
    });
    fireAndForgetOrionDocumentEvent(pool, {
      ...eventBase,
      eventType: 'VALIDACION_DEVUELTA',
      detail: `Paso ${pending.order}/${approvals.length} · ${comment}`,
    });
    void notifyEmails([review.submittedBy, ctx?.requester_email], {
      title: `Devuelto para corrección: ${docLabel}`,
      body: `Solicitud #${params.requestId} · ${params.actor.name || params.actor.email}: ${comment}`,
      url: buildAppUrl(`/process/request-general/view-request?id=${params.requestId}`),
      tag: `orion-review-returned-${params.requestId}-${params.fileId}`,
    });
  } else {
    await closeReviewTasks(pool, {
      requestId: params.requestId,
      fileId: params.fileId,
      status: 2,
      note: `Aprobado${comment ? `: ${comment}` : ''}`,
      executorId: params.actor.userId,
      onlyUserId: params.actor.userId,
    });
    const provisional: OrionReviewState = { ...review, approvals };
    const stillPending = currentPendingApproval(provisional);
    fireAndForgetOrionDocumentEvent(pool, {
      ...eventBase,
      eventType: 'VALIDACION_APROBADA',
      detail: `Paso ${pending.order}/${approvals.length}${comment ? ` · ${comment}` : ''}`,
    });

    if (stillPending) {
      nextReview = provisional;
      nextState = { ...current, review: nextReview };
    } else {
      // El PDF no se modifica: el visto bueno se estampa al servirlo, en las cajas que
      // ubique el preparador (chulito en firma; firma guardada en la versión final).
      nextReview = { ...provisional, status: 'APROBADO', approvedAt: now };
      nextState = { ...current, review: nextReview };
      fireAndForgetOrionDocumentEvent(pool, {
        ...eventBase,
        eventType: 'APROBADO_PARA_FIRMA',
        detail: completedApprovals(nextReview)
          .map((a) => a.name || a.email)
          .join(', '),
      });
      void notifyEmails([review.submittedBy, ctx?.requester_email], {
        title: `Aprobado para firma: ${docLabel}`,
        body: `Solicitud #${params.requestId} · Ya puede preparar el documento, ubicar el visto bueno de los validadores y asignar firmantes.`,
        url: buildAppUrl(`/process/request-general/view-request?id=${params.requestId}`),
        tag: `orion-review-approved-${params.requestId}-${params.fileId}`,
      });
    }
  }

  const bag = setOrionDocumentInBag(loaded.bag, params.fileId, nextState);
  await upsertOrionFormBag(pool, params.requestId, loaded.field.id_form_field, bag);

  if (nextReview.status === 'EN_VALIDACION') {
    await openReviewTask(pool, {
      requestId: params.requestId,
      fileId: params.fileId,
      fileName: nextState.fileName,
      review: nextReview,
      subject: ctx?.subject_request ?? null,
    });
  }

  return { state: getOrionDocumentFromBag(bag, params.fileId), documents: bag.documents };
}

/**
 * Corrected PDF after a return (by a validator or a signer): new subversion. Since 2026-12-16
 * the validators who already approved keep their approval; the validator who asked for the
 * correction reviews the new subversion, then anyone who had not decided yet. Nothing is
 * approved by uploading the correction (see approvalsForCorrectedVersion).
 */
export async function resubmitOrionReview(
  pool: SqlPool,
  params: {
    requestId: number;
    fileId: string;
    pdfBase64: string;
    reason?: string | null;
    /** Opcional: nuevo orden de validadores; por defecto el de la ronda anterior. */
    validatorIds?: unknown;
    actor: OrionReviewActor;
    isAdmin: boolean;
  }
): Promise<{ state: OrionSignatureState; documents: Record<string, OrionSignatureState> }> {
  await assertCanSubmit(pool, params.requestId, params.actor, params.isAdmin);
  const flowValidators = await listRequestValidators(pool, params.requestId);
  const loaded = await loadOrionFormBagEnsured(pool, params.requestId);
  const current = getOrionDocumentFromBag(loaded.bag, params.fileId);
  if (current.review?.status !== 'DEVUELTO_CORRECCION') {
    throw httpError('Solo se puede subir una versión corregida de un documento devuelto.', 409);
  }
  const requested =
    Array.isArray(params.validatorIds) && params.validatorIds.length > 0
      ? params.validatorIds
      : previousReviewValidatorIds(current.review);
  // Un PDF de un Word validado no vuelve a pasar por validadores (ver más abajo).
  const validators =
    current.review.source === 'word' ? [] : resolveDocumentValidators(flowValidators, requested);

  const replaced = await replaceSynerlinkAttachmentContent(params.fileId, params.pdfBase64);
  if (!replaced) {
    throw httpError(brandText('No se pudo guardar el PDF corregido en SynerLink. Intente de nuevo.'), 502);
  }

  const previousLabel = resolveOrionVersionLabel(current.versionLabel);
  const versionLabel = nextOrionSubversionLabel(previousLabel);
  const reason = String(params.reason || '').trim() || current.review.returnReason || null;
  const now = new Date().toISOString();
  const base = buildNextVersionBaseState(current, {
    versionLabel,
    previousVersionLabel: previousLabel,
    reason,
  });
  // PDF de un Word validado: conserva esa aprobación (una sola validación, en el Word).
  const fromWord = current.review.source === 'word';
  // Validators who already approved keep it; whoever asked for the correction reviews again.
  const approvals = fromWord ? [] : approvalsForCorrectedVersion(current.review, validators, versionLabel);
  const stillPending = approvals.some((a) => a.decision === 'PENDIENTE');
  const review: OrionReviewState = fromWord
    ? keepWordApprovalForNewVersion(current.review, versionLabel)
    : autoApproveSubmitter(
        {
          status: stillPending ? 'EN_VALIDACION' : 'APROBADO',
          approvals,
          versionLabel,
          submittedAt: now,
          submittedBy: normalizeEmail(params.actor.email),
          approvedAt: stillPending ? null : now,
          returnReason: null,
          returnedBy: null,
          returnedAt: null,
          round: (current.review.round ?? 1) + 1,
        },
        params.actor,
        now
      );
  const state: OrionSignatureState = {
    ...base,
    orionDocumentId: null,
    externalRef: undefined,
    review,
  };
  const bag = setOrionDocumentInBag(loaded.bag, params.fileId, state);
  await upsertOrionFormBag(pool, params.requestId, loaded.field.id_form_field, bag);

  fireAndForgetOrionDocumentEvent(pool, {
    requestId: params.requestId,
    fileId: params.fileId,
    orionDocumentId: current.orionDocumentId ?? null,
    versionLabel,
    eventType: 'NUEVA_SUBVERSION',
    actorEmail: params.actor.email,
    actorName: params.actor.name ?? null,
    detail: `${previousLabel} → ${versionLabel}${reason ? ` · ${reason}` : ''}`,
  });
  if (fromWord) {
    return { state: getOrionDocumentFromBag(bag, params.fileId), documents: bag.documents };
  }
  fireAndForgetOrionDocumentEvent(pool, {
    requestId: params.requestId,
    fileId: params.fileId,
    versionLabel,
    eventType: 'ENVIADO_VALIDACION',
    actorEmail: params.actor.email,
    actorName: params.actor.name ?? null,
    detail: review.approvals.map((a) => `${a.order}. ${a.name || a.email}`).join(' · '),
  });
  recordSelfReviewEvents(pool, {
    requestId: params.requestId,
    fileId: params.fileId,
    orionDocumentId: null,
    versionLabel,
    review,
    actor: params.actor,
  });
  // Nobody left to review (the preparer removed whoever asked for the correction): approved now.
  const selfApproved = review.approvals.some((a) => a.comment === SELF_REVIEW_COMMENT && a.decidedAt === now);
  if (review.status === 'APROBADO' && !selfApproved) {
    fireAndForgetOrionDocumentEvent(pool, {
      requestId: params.requestId,
      fileId: params.fileId,
      orionDocumentId: null,
      versionLabel,
      eventType: 'APROBADO_PARA_FIRMA',
      actorEmail: params.actor.email,
      actorName: params.actor.name ?? null,
      detail: completedApprovals(review)
        .map((a) => a.name || a.email)
        .join(', '),
    });
  }

  const ctx = await getRequestOrionContext(pool, params.requestId);
  await openReviewTask(pool, {
    requestId: params.requestId,
    fileId: params.fileId,
    fileName: state.fileName,
    review,
    subject: ctx?.subject_request ?? null,
  });

  return { state: getOrionDocumentFromBag(bag, params.fileId), documents: bag.documents };
}
