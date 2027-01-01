import type { Prisma } from '../../../app/generated/prisma';
import { SGC_AUDIT_ACTIONS, writeSgcAudit } from '../audit';
import { authorizationStatusFor } from '../authorizations';
import { SGC_SUBPROCESS_URLS } from '../constants';
import { SgcError } from '../errors';
import { SGC_SIGNATURE_LABELS, requesterElaborates, type SgcFlowDefinition, type SgcTaskDefinition } from '../flows/definition';
import { assignmentStepKey, creationAuthorizationDenial, normalizeRejectionReason } from '../flows/roleModel';
import { assertSignersAllowed, canApproveFor, signerScopeFor, substituteApproverCheck } from './roleModel';
import { SGC_DOCUMENT_FLOW_CODE, SGC_DOCUMENT_REQUEST_TYPE_LABELS, SGC_REDISSEMINATION_FLOW_CODE, SGC_REDISSEMINATION_REQUEST_TYPE, isSgcDocumentRequestType, sgcRequestTypeLabel } from '../flows/documentFlow';
import { normalizeScopeEntry, resolveReaders, scopeKey, type SgcScopeEntry } from '../dissemination/scope';
import { isQualityVerificationSlot } from '../signature/qualityVerification';
import {
  SGC_PENDING_SUGGESTION,
  approvalStepsWithoutQualityPool,
  assertCanAssignParticipants,
  assignmentDenial,
  assignmentGaps,
  canAssignParticipants,
  canSuggestParticipants,
  firstTaskPeopleOf,
  firstWorkTask,
  isPendingSuggestion,
  poolSlotRoleDenial,
  sgcAssignmentPolicy,
  type SgcAssignerInput,
} from '../flows/assignment';
import {
  SGC_ASSIGNEE_STATUS_LABELS,
  SGC_REQUEST_STATUS_LABELS,
  SGC_TASK_STATUS_LABELS,
  assigneesInTurn,
  firstTask,
  normalizeSigners,
  parseSigningModes,
  pickAssigneeForDecision,
  planSignerChange,
  resolveNextStep,
  signingModeFor,
  taskOutcome,
  type SgcAssigneeState,
  type SgcAssigneeStatus,
  type SgcRequestStatus,
  type SgcTaskStatus,
} from '../flows/engine';
import { SGC_NOTIFICATION_TITLES, recipients, requestUrl, taskUrl, type SgcNotification, type SgcNotifier } from '../notifications';
import { canCreateDocumentRequest, type SgcCompanyAccess } from '../permissions';
import { getDraftForSubmitError, pickCurrentDraft } from '../draft/current';
import { findDuplicateBySha } from '../draft/view';
import { checklistFieldsFor, normalizeChecklist } from '../signature/checklist';
import { SGC_SIGNATURE_NOTICE, SGC_SIGNATURE_STATUS_LABELS, describeSignaturePoint, signaturePointFor, type SgcSignatureStatus } from '../signature/signaturePoint';
import { isPdf, isWord, sha256Hex } from '../storage';
import { draftFormatsFor, parseDraftExtensions } from '../headerTemplates';
import { xlsxToSheet } from '../pdf/viewable';
import { isXlsx as isXlsxWorkbook } from '../training/xlsx';
import { currentDraftInTx, recordQualityCheck, recordSignature, type SgcSignatureRequest } from './signatureRecord';
import { getPoolMembers, getPoolTypeCodes } from './authorizations';
import type { SgcActor, SgcDb } from './catalogs';
import type { SgcUploader } from './documents';
import { getCurrentFlowVersion, loadDefinition } from './flows';
import { resolveElaboratorFor } from './elaborator';
import { describeElaboratorChoice } from '../flows/elaborator';
import { isHeaderMandatory, isQualitySelfReviewEnabled, isTrainingClosedByQuality } from './companySettings';
import { crossStepSignerDenial, elaboratorMayReview, requesterMayElaborate, reviewExemptions, signerSegregationDenial, signerStepKind, type SgcOtherStepSigners, type SgcSegregationContext } from '../flows/segregation';
import { guideInputOf, loadParentDocument } from './coding';
import { assertParentForNewChild } from './hierarchy';
import { inheritsParentNumber } from '../coding';
import { activateReaders, buildScopeDirectory, checkReadThreshold, getDisseminationView, getMyReading } from './dissemination';
import { getTrainingView } from './training';
import { SGC_TRAINING_FLAG_SOURCE_LABELS, SGC_TRAINING_LOCKED_ROLES, effectiveRequiresTraining, parseTrainingChoice, trainingFlagSource } from '../training/flag';
import { annulUnpublishedVersion, publishApprovedVersion, type SgcPublishResult } from './vigencia';
import { isApprovalStep, isSubstituteAssigner } from './approvers';
import { SGC_AUTH_TYPE_SUBSTITUTES, normalizeSubstitution, substitutionDenial } from '../approvers';
import { brandText } from '../../brand/config';

/**
 * Solicitudes y «Tareas documentales» del SGC (Sprint 2): instancias del
 * motor de flujos validados sobre tablas propias (sgc.request, sgc.task,
 * sgc.task_assignee, sgc.interaction…). COPIA CONGELADA del comportamiento de
 * la vista interna de solicitudes de SynerLink (historial de interacciones,
 * tareas con responsable, reasignación, adjuntos, información adicional),
 * sin tocar las tablas de solicitudes generales.
 *
 * Toda acción corre en una transacción que primero bloquea la fila de la
 * solicitud (dos firmas en paralelo no pueden adelantar el flujo dos veces) y
 * deja rastro en el historial propio y en sgc.audit_log. Las notificaciones
 * se envían DESPUÉS de confirmar la transacción.
 */

type Tx = Prisma.TransactionClient;
const TX_OPTS = { maxWait: 10_000, timeout: 30_000 } as const;

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const DRAFT_EXT = /\.(docx|doc|pdf|xlsx)$/i;
/** Sprint 6: soportes que no se admiten (se ejecutan o se abren como página en el navegador). */
const BLOCKED_SUPPORT_EXT = /\.(exe|bat|cmd|com|msi|scr|ps1|vbs|vbe|js|jse|wsf|hta|jar|html?|svg|xhtml|lnk|dll)$/i;

function text(value: unknown, label: string, max: number, min = 1): string {
  const s = typeof value === 'string' ? value.trim() : '';
  if (s.length < min) throw new SgcError(min > 1 ? `${label} es obligatorio (mínimo ${min} caracteres).` : `${label} es obligatorio.`);
  if (s.length > max) throw new SgcError(`${label} admite máximo ${max} caracteres.`);
  return s;
}

/** Sprint 10: ¿la solicitud requiere capacitación? (confirmada → sugerida → tipo documental). */
export function requiresTrainingOf(request: { requires_training?: boolean | null; requires_training_suggested?: boolean | null; documentType?: { requires_training: boolean } | null }): boolean {
  return effectiveRequiresTraining({ confirmed: request.requires_training, suggested: request.requires_training_suggested, typeDefault: request.documentType?.requires_training ?? true });
}

function lower(email: string | null | undefined): string {
  return (email ?? '').trim().toLowerCase();
}

// ---------------------------------------------------------------------------
// Personas habilitadas y nombres
// ---------------------------------------------------------------------------

/** Personas con permiso de gestión o Calidad del SGC en la empresa (elegibles como firmantes). */
export async function listEligibleUsers(db: SgcDb | Tx, idCompany: number): Promise<{ email: string; name: string | null }[]> {
  const rows = await db.subprocessUserCompany.findMany({
    where: {
      subprocess: { subprocess_url: { in: [SGC_SUBPROCESS_URLS.gestion, SGC_SUBPROCESS_URLS.calidad] } },
      companyUser: { company: { id_company: idCompany }, user: { isActive: true } },
    },
    select: { companyUser: { select: { user: { select: { email: true, name: true } } } } },
  });
  const map = new Map<string, string | null>();
  for (const r of rows) map.set(lower(r.companyUser.user.email), r.companyUser.user.name);
  return [...map.entries()].map(([email, name]) => ({ email, name })).sort((a, b) => (a.name ?? a.email).localeCompare(b.name ?? b.email, 'es'));
}

/** Personas con el permiso de Aseguramiento de Calidad del SGC en la empresa (activas, en minúscula). */
export async function listQualityEmails(db: SgcDb | Tx, idCompany: number): Promise<Set<string>> {
  const rows = await db.subprocessUserCompany.findMany({
    where: { subprocess: { subprocess_url: SGC_SUBPROCESS_URLS.calidad }, companyUser: { company: { id_company: idCompany }, user: { isActive: true } } },
    select: { companyUser: { select: { user: { select: { email: true } } } } },
  });
  return new Set(rows.map((r) => lower(r.companyUser.user.email)).filter(Boolean));
}

/**
 * Contexto de segregación de la solicitud con la EXCEPCIÓN PARA CALIDAD del
 * 2026-10-13 (lib/sgc/flows/segregation.ts): quiénes son de Calidad hoy y si
 * la empresa habilitó que Calidad revise lo que elabora.
 */
export async function segregationOf(db: SgcDb | Tx, request: { id_company: number; requester_email: string; elaborator_email: string }): Promise<SgcSegregationContext> {
  const [quality, qualitySelfReview] = await Promise.all([listQualityEmails(db, request.id_company), isQualitySelfReviewEnabled(db, request.id_company)]);
  return { requesterEmail: lower(request.requester_email), elaboratorEmail: lower(request.elaborator_email), quality, qualitySelfReview };
}

/**
 * COD-14 / URS-FLU-01: people of every signature step (elaboró, revisó, aprobó)
 * of the request, by step key: the active assigned signers (or `overrides`, the
 * list about to be saved) plus whoever already signed that step in any round
 * (pool slots and substitutes included).
 */
export async function signatureStepPeople(tx: Tx, idRequest: number, overrides?: ReadonlyMap<string, readonly string[]>): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  const add = (key: string, email: string | null | undefined) => {
    const e = lower(email);
    if (!e) return;
    const set = out.get(key) ?? new Set<string>();
    set.add(e);
    out.set(key, set);
  };
  const active = await tx.sgcRequestSigner.findMany({ where: { id_request: idRequest, is_active: true }, select: { step_key: true, user_email: true } });
  for (const r of active) if (!overrides?.has(r.step_key)) add(r.step_key, r.user_email);
  for (const [key, emails] of overrides ?? []) for (const e of emails) add(key, e);
  const signed = await tx.sgcTaskAssignee.findMany({
    where: { task: { id_request: idRequest }, status: 'aprobado', signature_meaning: { in: ['elaboro', 'reviso', 'aprobo'] } },
    select: { user_email: true, decided_by: true, task: { select: { task_key: true } } },
  });
  for (const a of signed) add(a.task.task_key, a.decided_by ?? a.user_email);
  return out;
}

/** The other signature steps of the version, to check `crossStepSignerDenial` for `stepKey`. */
export function otherSignatureSteps(people: ReadonlyMap<string, ReadonlySet<string>>, def: SgcFlowDefinition, stepKey: string): SgcOtherStepSigners[] {
  return [...people].filter(([key]) => key !== stepKey).map(([key, emails]) => ({ stepName: def.tasks.find((t) => t.key === key)?.name ?? key, emails: [...emails] }));
}

/** Throws (409) when any of `emails` already signs another signature step of the version (COD-14). */
export async function assertDistinctSignersPerStep(tx: Tx, idRequest: number, def: SgcFlowDefinition, stepDef: SgcTaskDefinition, emails: readonly string[], overrides?: ReadonlyMap<string, readonly string[]>) {
  const kind = signerStepKind(stepDef);
  if (kind === 'otro') return;
  const others = otherSignatureSteps(await signatureStepPeople(tx, idRequest, overrides), def, stepDef.key);
  for (const e of emails) {
    const denial = crossStepSignerDenial(e, kind, stepDef.name, others);
    if (denial) throw new SgcError(denial, 409);
  }
}

async function namesFor(db: SgcDb | Tx, emails: Iterable<string | null | undefined>): Promise<Map<string, string | null>> {
  const list = [...new Set([...emails].map(lower).filter(Boolean))];
  if (list.length === 0) return new Map();
  const users = await db.user.findMany({ where: { email: { in: list } }, select: { email: true, name: true } });
  return new Map(users.map((u) => [lower(u.email), u.name]));
}

// ---------------------------------------------------------------------------
// Núcleo del motor: activar la tarea de un paso
// ---------------------------------------------------------------------------

type RequestRow = Prisma.SgcRequestGetPayload<{ include: { documentType: true } }>;

interface EngineCtx {
  tx: Tx;
  request: RequestRow;
  def: SgcFlowDefinition;
  notifications: SgcNotification[];
  actor: SgcActor;
  subjectLabel: string;
}

export async function addInteraction(
  tx: Tx,
  idRequest: number,
  kind: string,
  author: string,
  body: string,
  opts: { idTask?: number | null; meta?: unknown; notifyEmails?: string[] } = {}
) {
  await tx.sgcInteraction.create({
    data: {
      id_request: idRequest,
      id_task: opts.idTask ?? null,
      kind,
      author_email: author,
      body: body.slice(0, 8000),
      meta_json: opts.meta === undefined ? null : JSON.stringify(opts.meta),
      notify_emails: opts.notifyEmails?.length ? opts.notifyEmails.join('; ').slice(0, 2000) : null,
    },
  });
}

/**
 * Crea la tarea de un paso con sus responsables según la definición:
 * solicitante, elaborador, firmantes configurados por el elaborador (+ el
 * cupo del grupo de verificación, al final) o el grupo de Calidad. Si el paso
 * está deshabilitado en el motor, queda «en espera» sin responsables.
 */
async function activateTask(ctx: EngineCtx, taskDef: SgcTaskDefinition, round: number): Promise<void> {
  const { tx, request } = ctx;
  const flowTaskDef = await tx.sgcFlowTaskDef.findUnique({
    where: { id_flow_version_task_key: { id_flow_version: request.id_flow_version, task_key: taskDef.key } },
  });
  if (!flowTaskDef) throw new SgcError('La definición del flujo no tiene esa tarea.', 500);
  const now = new Date();

  if (!taskDef.isEnabled) {
    const task = await tx.sgcTask.create({
      data: { id_request: request.id_request, id_flow_task_def: flowTaskDef.id_flow_task_def, task_key: taskDef.key, name: taskDef.name, step_order: taskDef.stepOrder, round, status: 'en_espera', started_at: now },
    });
    await tx.sgcRequest.update({ where: { id_request: request.id_request }, data: { status: 'en_espera', current_task_key: taskDef.key } });
    await addInteraction(tx, request.id_request, 'sistema', ctx.actor.email, `La solicitud llegó a «${taskDef.name}». Este paso está definido en el flujo, pero el sistema aún no lo ejecuta (se habilita en el Sprint 4): la solicitud queda en espera.`, { idTask: task.id_task });
    ctx.notifications.push({
      emails: recipients([request.requester_email, request.elaborator_email], ctx.actor.email),
      payload: { title: SGC_NOTIFICATION_TITLES.avance, body: `#${request.id_request} · ${taskDef.name} — ${ctx.subjectLabel}`, url: requestUrl(request.id_request), tag: `sgc-request-${request.id_request}` },
    });
    return;
  }

  // Sprint 4 — DIVULGACIÓN: un cupo de lectura firmada («Leyó») por cada persona del alcance.
  if (taskDef.assignment === 'alcance') {
    const task = await tx.sgcTask.create({
      data: { id_request: request.id_request, id_flow_task_def: flowTaskDef.id_flow_task_def, task_key: taskDef.key, name: taskDef.name, step_order: taskDef.stepOrder, round, status: 'abierta', signing_mode: 'paralelo', started_at: now },
    });
    await tx.sgcRequest.update({ where: { id_request: request.id_request }, data: { current_task_key: taskDef.key, status: 'abierta' } });
    await activateReaders({ tx, request, idTask: task.id_task, poolTypeCode: taskDef.poolAuthorizationTypeCode, actor: ctx.actor, notifications: ctx.notifications });
    return;
  }

  const modes = parseSigningModes(request.signing_modes_json);
  const mode = signingModeFor(taskDef, modes);
  const point = signaturePointFor(taskDef.signatureMeaning);
  const slots: { userEmail: string | null; poolTypeCode: string | null; order: number }[] = [];
  if (taskDef.assignment === 'solicitante') slots.push({ userEmail: lower(request.requester_email), poolTypeCode: null, order: 1 });
  // S15 (R27): «creador» = quien elabora el documento (prepara y dicta la capacitación).
  else if (taskDef.assignment === 'elaborador' || taskDef.assignment === 'creador') slots.push({ userEmail: lower(request.elaborator_email), poolTypeCode: null, order: 1 });
  else if (taskDef.assignment === 'firmantes') {
    const signers = await tx.sgcRequestSigner.findMany({ where: { id_request: request.id_request, step_key: taskDef.key, is_active: true }, orderBy: { sign_order: 'asc' } });
    if (signers.length === 0) throw new SgcError(`Falta asignar los firmantes de «${taskDef.name}».`, 409);
    signers.forEach((s, i) => slots.push({ userEmail: lower(s.user_email), poolTypeCode: null, order: i + 1 }));
  }
  // S15 (D18): en la capacitación del creador, el cierre de Calidad (cupo del grupo) es un ajuste de la empresa (encendido por defecto).
  const skipPool = taskDef.assignment === 'creador' && taskDef.role === 'capacitacion' && !(await isTrainingClosedByQuality(tx, request.id_company));
  if (taskDef.poolAuthorizationTypeCode && !skipPool) slots.push({ userEmail: null, poolTypeCode: taskDef.poolAuthorizationTypeCode, order: slots.length + 1 });
  if (slots.length === 0) throw new SgcError(`La tarea «${taskDef.name}» no tiene responsables.`, 500);
  // S15: una tarea de un responsable con cupo de grupo (la capacitación del creador que cierra Calidad) va EN ORDEN: primero la persona, luego el grupo.
  const effectiveMode = mode ?? (slots.length > 1 && !taskDef.multiAssignee ? ('orden' as const) : null);

  const task = await tx.sgcTask.create({
    data: {
      id_request: request.id_request,
      id_flow_task_def: flowTaskDef.id_flow_task_def,
      task_key: taskDef.key,
      name: taskDef.name,
      step_order: taskDef.stepOrder,
      round,
      status: 'abierta',
      signing_mode: effectiveMode,
      started_at: now,
    },
  });
  const typeIds = new Map<string, number>();
  for (const code of [taskDef.authorizationTypeCode, taskDef.poolAuthorizationTypeCode].filter((c): c is string => !!c)) {
    const t = await tx.sgcAuthorizationType.findUnique({ where: { id_company_code: { id_company: request.id_company, code } } });
    if (!t || !t.is_active) throw new SgcError(`El tipo de autorización ${code} no existe o está inactivo en la empresa.`, 409);
    typeIds.set(code, t.id_authorization_type);
  }
  const created: SgcAssigneeState[] = [];
  for (const s of slots) {
    const a = await tx.sgcTaskAssignee.create({
      data: { id_task: task.id_task, user_email: s.userEmail, pool_type_code: s.poolTypeCode, sign_order: s.order, status: 'pendiente', signature_status: point.signatureStatus, signature_meaning: point.signatureMeaning },
    });
    created.push({ id: a.id_task_assignee, userEmail: s.userEmail, poolTypeCode: s.poolTypeCode, signOrder: s.order, status: 'pendiente' });
    const authType = s.poolTypeCode ?? (taskDef.isAuthorization ? taskDef.authorizationTypeCode : null);
    if (authType) {
      await tx.sgcAuthorization.create({
        data: { id_company: request.id_company, id_authorization_type: typeIds.get(authType)!, id_request: request.id_request, id_task_assignee: a.id_task_assignee, assigned_email: s.userEmail, status: 'pendiente' },
      });
    }
  }
  await tx.sgcRequest.update({ where: { id_request: request.id_request }, data: { current_task_key: taskDef.key, status: 'abierta' } });
  const who = slots.map((s) => s.userEmail ?? `grupo ${s.poolTypeCode}`).join(', ');
  const modeText = effectiveMode ? ` · firma ${effectiveMode === 'orden' ? 'en orden' : 'en paralelo'}` : '';
  await addInteraction(tx, request.id_request, 'estado', ctx.actor.email, `Tarea «${taskDef.name}»${round > 1 ? ` (ronda ${round})` : ''} asignada a: ${who}${modeText}.`, { idTask: task.id_task });
  await notifyTurn(ctx, task.id_task, taskDef, created, effectiveMode);
}

/** Notifica a quienes les toca (personas y, si es un cupo de grupo, a su grupo). */
async function notifyTurn(ctx: EngineCtx, idTask: number, taskDef: { name: string; isAuthorization: boolean }, assignees: SgcAssigneeState[], mode: 'orden' | 'paralelo' | null) {
  const turn = assigneesInTurn(assignees, mode);
  const people = recipients(turn.map((a) => a.userEmail), ctx.actor.email);
  const body = `#${ctx.request.id_request} · ${taskDef.name} — ${ctx.subjectLabel}`;
  if (people.length) {
    ctx.notifications.push({ emails: people, payload: { title: taskDef.isAuthorization ? SGC_NOTIFICATION_TITLES.autorizacionPendiente : SGC_NOTIFICATION_TITLES.tareaAsignada, body, url: taskUrl(idTask), tag: `sgc-task-${idTask}` } });
  }
  for (const code of new Set(turn.filter((a) => !a.userEmail && a.poolTypeCode).map((a) => a.poolTypeCode!))) {
    const members = recipients(await getPoolMembers(ctx.tx, ctx.request.id_company, code), ctx.actor.email);
    // S14 (R26): el aviso del cupo de grupo dice lo que es (una tarea como la preparación de la capacitación no
    // es una «autorización») y lleva a la TAREA, que también está en «Tareas documentales» y se resuelve ahí.
    if (members.length) ctx.notifications.push({ emails: members, payload: { title: taskDef.isAuthorization ? SGC_NOTIFICATION_TITLES.autorizacionPendiente : SGC_NOTIFICATION_TITLES.tareaAsignada, body, url: taskUrl(idTask), tag: `sgc-task-${idTask}-grupo` } });
  }
}

/**
 * Después de resolver una tarea: activa el siguiente paso o cierra la
 * solicitud. Sprint 4: al cerrarse COMPLETADA una solicitud documental con
 * versión aprobada, la versión pasa a VIGENTE y la anterior a OBSOLETA en la
 * misma transacción (vigencia automática).
 */
async function advanceAfterResolved(ctx: EngineCtx, fromKey: string, now: Date, me: string): Promise<{ next: string; published: SgcPublishResult | null }> {
  const { tx, request, def } = ctx;
  const condition = { requestType: request.request_type, requiresTraining: requiresTrainingOf(request) };
  const step = resolveNextStep(def, fromKey, 'aprobar', condition);
  if (step.kind === 'task') {
    await activateTask(ctx, step.task, 1);
    return { next: step.task.key, published: null };
  }
  let published: SgcPublishResult | null = null;
  if (step.status === 'completada') {
    const fresh = await tx.sgcRequest.findUniqueOrThrow({ where: { id_request: request.id_request } });
    // 2026-10-26: una REDIVULGACIÓN divulga la versión que ya está vigente: al cerrarse no publica nada.
    if (fresh.id_document_version && fresh.request_type !== SGC_REDISSEMINATION_REQUEST_TYPE) published = await publishApprovedVersion(tx, fresh, ctx.actor, now);
  }
  await tx.sgcRequest.update({ where: { id_request: request.id_request }, data: { status: step.status, current_task_key: null, closed_by: me, closed_at: now } });
  const vigencia = published
    ? `\n${published.code} V${published.versionNumber} VIGENTE desde ${published.effectiveDate}; próxima revisión ${published.reviewDueDate}.${published.obsolete ? ` La V${published.obsolete.versionNumber} queda OBSOLETA.` : ''}`
    : '';
  await addInteraction(tx, request.id_request, 'estado', me, `Solicitud cerrada: ${SGC_REQUEST_STATUS_LABELS[step.status]}.${vigencia}`, { meta: published ? { published } : undefined });
  if (published) {
    const readers = await tx.sgcReadRecord.findMany({ where: { id_request: request.id_request, status: 'leido' }, select: { user_email: true } });
    const signers = await tx.sgcRequestSigner.findMany({ where: { id_request: request.id_request, is_active: true }, select: { user_email: true } });
    ctx.notifications.push({
      emails: recipients([request.requester_email, request.elaborator_email, ...signers.map((x) => x.user_email), ...readers.map((x) => x.user_email)], me),
      payload: { title: SGC_NOTIFICATION_TITLES.documentoVigente, body: `${published.code} V${published.versionNumber} está vigente desde ${published.effectiveDate} — ${request.subject}`.slice(0, 300), url: `/process/sgc-documental/documentos/${published.idDocument}?empresa=${request.id_company}`, tag: `sgc-doc-${published.idDocument}` },
    });
  }
  return { next: step.status, published };
}

async function lockRequest(tx: Tx, idRequest: number): Promise<RequestRow> {
  // El UPDATE toma el bloqueo exclusivo de la fila hasta el COMMIT.
  await tx.sgcRequest.update({ where: { id_request: idRequest }, data: { updated_at: new Date() } }).catch(() => {
    throw new SgcError('Solicitud no encontrada.', 404);
  });
  return tx.sgcRequest.findUniqueOrThrow({ where: { id_request: idRequest }, include: { documentType: true } });
}

async function send(notifier: SgcNotifier, notifications: SgcNotification[]) {
  const real = notifications.filter((n) => n.emails.length > 0);
  if (real.length) await notifier(real).catch((e) => console.error('[sgc/notificaciones]', e));
}

// ---------------------------------------------------------------------------
// Crear una solicitud documental
// ---------------------------------------------------------------------------

export interface SgcCreateRequestInput {
  idCompany: number;
  flowCode?: string;
  requestType: unknown;
  subject: unknown;
  description: unknown;
  idDocument?: unknown;
  idProcess?: unknown;
  idDocumentType?: unknown;
  /** Sprint 8: documento padre de un formato o instructivo que hereda su número (guía de codificación). */
  idParentDocument?: unknown;
  /** Sprint 10: SUGERENCIA del solicitante: ¿requiere capacitación? (sí, no o vacío = según el tipo). */
  requiresTraining?: unknown;
  /** IGNORADO desde el 2026-10-05: el elaborador sale de la configuración (resolveElaboratorFor). */
  elaboratorEmail?: unknown;
  formValues?: Record<string, unknown>;
}

function validateFieldValue(field: SgcFlowDefinition['formFields'][number], raw: unknown): string | null {
  if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) {
    if (field.required) throw new SgcError(`«${field.label}» es obligatorio.`);
    return null;
  }
  const value = String(raw).trim();
  if (value.length > 4000) throw new SgcError(`«${field.label}» admite máximo 4000 caracteres.`);
  switch (field.type) {
    case 'numero':
      if (!Number.isFinite(Number(value))) throw new SgcError(`«${field.label}» debe ser un número.`);
      break;
    case 'fecha':
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new SgcError(`«${field.label}» debe ser una fecha AAAA-MM-DD.`);
      break;
    case 'seleccion':
      if (!field.options.includes(value)) throw new SgcError(`«${field.label}»: opción no permitida.`);
      break;
    case 'si_no':
      if (value !== 'si' && value !== 'no') throw new SgcError(`«${field.label}» debe ser sí o no.`);
      break;
    case 'texto':
      if (value.length > 300) throw new SgcError(`«${field.label}» admite máximo 300 caracteres.`);
      break;
  }
  return value;
}

async function saveFieldValues(tx: Tx, idRequest: number, idFlowVersion: number, fields: SgcFlowDefinition['formFields'], values: Record<string, unknown>, actor: string, partial: boolean) {
  const rows = await tx.sgcFlowFormField.findMany({ where: { id_flow_version: idFlowVersion } });
  const idOf = new Map(rows.map((r) => [`${r.task_key ?? ''}:${r.field_key}`, r.id_flow_form_field]));
  const saved: Record<string, string | null> = {};
  for (const f of fields) {
    if (partial && !(f.key in values)) continue;
    const value = validateFieldValue(f, values[f.key]);
    const id = idOf.get(`${f.taskKey ?? ''}:${f.key}`)!;
    await tx.sgcFormValue.upsert({
      where: { id_request_id_flow_form_field: { id_request: idRequest, id_flow_form_field: id } },
      create: { id_request: idRequest, id_flow_form_field: id, value_text: value, updated_by: actor },
      update: { value_text: value, updated_by: actor },
    });
    saved[f.key] = value;
  }
  return saved;
}

export async function createRequest(db: SgcDb, notifier: SgcNotifier, access: SgcCompanyAccess, input: SgcCreateRequestInput, actor: SgcActor) {
  if (!canCreateDocumentRequest(access)) throw new SgcError('Solo quien gestiona documentos del SGC puede crear una solicitud documental.', 403);
  const idCompany = input.idCompany;
  if (!isSgcDocumentRequestType(input.requestType)) throw new SgcError('Tipo de solicitud inválido.');
  const requestType = input.requestType;
  // S14 (R21): el campo se llama «Nombre del documento» (antes «Asunto»); el documento vigente lleva este nombre.
  const subject = text(input.subject, 'El nombre del documento', 300, 5);
  const description = text(input.description, 'La justificación', 4000, 10);
  // 2026-10-05 (demo PiSA): el solicitante NO elige al elaborador. Si la petición trae
  // elaboratorEmail (pantalla vieja o llamada directa a la API), se IGNORA y queda en la auditoría.
  const ignoredElaborator = typeof input.elaboratorEmail === 'string' && input.elaboratorEmail.trim() ? lower(input.elaboratorEmail) : null;
  const eligible = new Set((await listEligibleUsers(db, idCompany)).map((u) => u.email));

  let idDocument: number | null = null;
  let idProcess: number | null = null;
  let idDocumentType: number | null = null;
  let idParentDocument: number | null = null;
  if (requestType === 'nuevo') {
    idProcess = Number(input.idProcess);
    idDocumentType = Number(input.idDocumentType);
    const [proc, type] = await Promise.all([
      Number.isInteger(idProcess) ? db.sgcProcessMap.findFirst({ where: { id_process_map: idProcess, id_company: idCompany, is_active: true } }) : null,
      Number.isInteger(idDocumentType) ? db.sgcDocumentType.findFirst({ where: { id_document_type: idDocumentType, id_company: idCompany, is_active: true } }) : null,
    ]);
    if (!proc) throw new SgcError('Seleccione un proceso activo de la empresa.');
    if (!type) throw new SgcError('Seleccione un tipo documental activo de la empresa.');
    // Sprint 8: si el tipo hereda el número de su documento padre (guía de codificación), el padre es obligatorio.
    const guide = await db.sgcCodingGuide.findUnique({ where: { id_company: idCompany } });
    const hasParent = input.idParentDocument !== undefined && input.idParentDocument !== null && input.idParentDocument !== '';
    if (guide && inheritsParentNumber(guideInputOf(guide), type.code)) {
      const raw = Number(input.idParentDocument);
      if (!hasParent || !Number.isInteger(raw)) {
        throw new SgcError(`Un documento de tipo ${type.name} hereda el número de su documento padre: seleccione el documento padre (por ejemplo, el procedimiento).`);
      }
      idParentDocument = (await loadParentDocument(db, idCompany, raw)).idDocument;
    }
    // 2026-10-19 (documentos padre e hijos): el procedimiento (tipo padre) NO tiene padre; un hijo
    // puede indicar su padre aunque su tipo no herede el número, y al aprobarse la relación se crea sola.
    if (hasParent) idParentDocument = (await assertParentForNewChild(db, idCompany, Number(input.idParentDocument), type)).id_document;
  } else {
    idDocument = Number(input.idDocument);
    const doc = Number.isInteger(idDocument) ? await db.sgcDocument.findFirst({ where: { id_document: idDocument, id_company: idCompany } }) : null;
    if (!doc) throw new SgcError('Seleccione el documento vigente sobre el que se hace la solicitud.');
    if (doc.status !== 'vigente') throw new SgcError('Solo se pide una nueva versión o modificación de un documento VIGENTE.', 409);
    // 2026-10-26: una redivulgación en curso no impide pedir una nueva versión (son independientes).
    const open = await db.sgcRequest.findFirst({ where: { id_document: idDocument, status: { in: ['abierta', 'en_espera'] }, request_type: { not: SGC_REDISSEMINATION_REQUEST_TYPE } } });
    if (open) throw new SgcError(`El documento ya tiene la solicitud #${open.id_request} en curso.`, 409);
    idProcess = doc.id_process_map;
    idDocumentType = doc.id_document_type;
  }

  const { process, version } = await getCurrentFlowVersion(db, idCompany, input.flowCode ?? SGC_DOCUMENT_FLOW_CODE);
  const def = await loadDefinition(db, version.id_flow_version);
  // 2026-10-05: el elaborador sale de la CONFIGURACIÓN (matriz de responsables del proceso ×
  // tipo documental; si no define a nadie, Aseguramiento de Calidad), nunca del solicitante.
  // Si la política exige que quien crea el documento sea de Calidad, solo cuentan los de Calidad.
  const policy = sgcAssignmentPolicy();
  // S15 (DOC v7, R16 y D15): quien hace la solicitud la ELABORA, en cualquier área; no hay matriz ni respaldo de Calidad.
  const v7 = requesterElaborates(def);
  const requireQuality = firstWorkTask(def)?.assignment === 'elaborador' && policy === 'tarea_y_calidad';
  const resolved = v7
    ? { choice: { email: lower(actor.email), source: 'solicitante' as const, candidates: [lower(actor.email)], discarded: [] as { email: string; reason: string }[] }, matrixLabel: null }
    : await resolveElaboratorFor(db, idCompany, { idProcess, idDocumentType }, { requesterEmail: actor.email, eligible, requireQuality });
  if (!resolved.choice) {
    throw new SgcError(
      'No hay quién elabore el documento: configure el elaborador del proceso en la matriz de responsables (Administración de flujos validados) o asigne el permiso de Aseguramiento de Calidad del SGC a otra persona distinta de quien hace la solicitud.',
      409
    );
  }
  const elaborator = resolved.choice.email;
  const elaboratorNote = v7
    ? `Quien hace la solicitud elabora el documento (flujo «${process.name}» v${version.version_number}, RN 2026-10-13): ${elaborator}. Aseguramiento de Calidad autoriza primero la creación; solo Calidad puede redirigir la elaboración, con motivo.`
    : describeElaboratorChoice(resolved.choice as Parameters<typeof describeElaboratorChoice>[0], resolved.matrixLabel);
  const requestFields = def.formFields.filter((f) => f.taskKey === null);
  for (const f of requestFields) validateFieldValue(f, input.formValues?.[f.key]);
  const notifications: SgcNotification[] = [];

  const result = await db.$transaction(async (tx) => {
    const created = await tx.sgcRequest.create({
      data: {
        id_company: idCompany,
        id_flow_process: process.id_flow_process,
        id_flow_version: version.id_flow_version,
        request_type: requestType,
        subject,
        description,
        id_document: idDocument,
        id_process_map: idProcess,
        id_document_type: idDocumentType,
        id_parent_document: idParentDocument,
        requires_training_suggested: parseTrainingChoice(input.requiresTraining),
        // S15 (DOC v7): el solicitante es quien elabora, así que su elección de capacitación queda confirmada.
        ...(v7 && parseTrainingChoice(input.requiresTraining) !== null ? { requires_training: parseTrainingChoice(input.requiresTraining), training_confirmed_by: lower(actor.email), training_confirmed_at: new Date() } : {}),
        requester_email: lower(actor.email),
        elaborator_email: elaborator,
        status: 'abierta',
      },
    });
    const request = await tx.sgcRequest.findUniqueOrThrow({ where: { id_request: created.id_request }, include: { documentType: true } });
    await saveFieldValues(tx, request.id_request, version.id_flow_version, requestFields, input.formValues ?? {}, actor.email, false);
    const ctx: EngineCtx = { tx, request, def, notifications, actor, subjectLabel: subject };
    const start = firstTask(def);
    const startDef = await tx.sgcFlowTaskDef.findUniqueOrThrow({ where: { id_flow_version_task_key: { id_flow_version: version.id_flow_version, task_key: start.key } } });
    const now = new Date();
    const startTask = await tx.sgcTask.create({
      data: { id_request: request.id_request, id_flow_task_def: startDef.id_flow_task_def, task_key: start.key, name: start.name, step_order: start.stepOrder, status: 'resuelta', started_at: now, ended_at: now, resolved_by: lower(actor.email), resolution: 'Solicitud registrada.' },
    });
    await addInteraction(tx, request.id_request, 'estado', actor.email, `Solicitud documental creada (${SGC_DOCUMENT_REQUEST_TYPE_LABELS[requestType]}). Flujo «${process.name}» versión ${version.version_number}.`, { idTask: startTask.id_task });
    await addInteraction(tx, request.id_request, 'sistema', actor.email, elaboratorNote, {
      idTask: startTask.id_task,
      meta: { elaborator, source: resolved.choice!.source, matrix: resolved.matrixLabel, candidates: resolved.choice!.candidates, discarded: resolved.choice!.discarded },
    });
    const next = resolveNextStep(def, start.key, 'aprobar', { requestType, requiresTraining: requiresTrainingOf(request) });
    if (next.kind === 'task') await activateTask(ctx, next.task, 1);
    await writeSgcAudit(tx, {
      idCompany,
      actorEmail: actor.email,
      action: SGC_AUDIT_ACTIONS.solicitudCreada,
      entity: 'request',
      entityId: request.id_request,
      after: {
        requestType,
        subject,
        idDocument,
        idProcess,
        idDocumentType,
        ...(idParentDocument ? { idParentDocument } : {}),
        elaborator,
        elaboratorSource: resolved.choice!.source,
        elaboratorMatrix: resolved.matrixLabel,
        ...(v7 ? { roleModel: 'solicitante_elabora' } : {}),
        ...(ignoredElaborator ? { elaboratorRequestedIgnored: ignoredElaborator } : {}),
        flowVersion: version.version_number,
      },
      ip: actor.ip,
      userAgent: actor.userAgent,
    });
    return { idRequest: request.id_request };
  }, TX_OPTS);
  await send(notifier, notifications);
  return result;
}

// ---------------------------------------------------------------------------
// 2026-10-26: REDIVULGACIÓN de un documento vigente (flujo REDIV)
// ---------------------------------------------------------------------------

export interface SgcRedisseminationInput {
  idDocument: unknown;
  entries: unknown;
  reason?: unknown;
  /** Calidad confirma que a quienes ya leyeron la versión les vuelve a aparecer la lectura. */
  confirmRepeat?: unknown;
}

export interface SgcRedisseminationPreview {
  idDocument: number;
  code: string;
  title: string;
  versionNumber: number;
  /** Personas que recibirán la tarea de lectura. */
  readers: number;
  /** De ellas, cuántas ya leyeron y firmaron esta versión (les vuelve a aparecer). */
  alreadyRead: number;
  alreadyReadEmails: string[];
  withoutAccess: string[];
  outsideCompany: string[];
  /** Hay una redivulgación de este documento en curso. */
  openRequest: number | null;
}

const MAX_REDISSEMINATION_ENTRIES = 50;

function redisseminationEntries(raw: unknown): SgcScopeEntry[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new SgcError('Indique a quién se redivulga: toda la empresa, departamentos, cargos o personas.');
  if (raw.length > MAX_REDISSEMINATION_ENTRIES) throw new SgcError(`Máximo ${MAX_REDISSEMINATION_ENTRIES} entradas en el alcance.`);
  const seen = new Set<string>();
  const out: SgcScopeEntry[] = [];
  for (const r of raw) {
    const e = normalizeScopeEntry(r);
    const key = scopeKey(e);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

/** Documento VIGENTE con su versión vigente y su PDF controlado (lo que se vuelve a divulgar). */
async function redisseminationTarget(db: SgcDb | Tx, access: SgcCompanyAccess, idDocumentRaw: unknown) {
  const idDocument = Number(idDocumentRaw);
  const doc = Number.isInteger(idDocument) ? await db.sgcDocument.findFirst({ where: { id_document: idDocument, id_company: access.idCompany } }) : null;
  if (!doc) throw new SgcError('Documento no encontrado.', 404);
  if (doc.status !== 'vigente' || !doc.current_version_id) throw new SgcError('Solo se redivulga un documento VIGENTE.', 409);
  const version = await db.sgcDocumentVersion.findUnique({ where: { id_document_version: doc.current_version_id } });
  if (!version || version.status !== 'vigente' || !version.pdf_item_id) throw new SgcError('La versión vigente no tiene su PDF controlado: no se puede redivulgar.', 409);
  return { doc, version };
}

/** Lectores del alcance y quiénes de ellos ya leyeron y firmaron ESTA versión (en cualquier divulgación anterior). */
async function redisseminationReaders(db: SgcDb | Tx, idCompany: number, idVersion: number, entries: readonly SgcScopeEntry[]) {
  const dir = await buildScopeDirectory(db as never, idCompany, entries);
  const res = resolveReaders(entries, dir);
  // Sin filtrar por correo (un alcance de toda la empresa pasaría el límite de parámetros de SQL Server): se cruza aquí.
  const signed = await db.sgcReadRecord.findMany({
    where: { status: 'leido', OR: [{ id_document_version: idVersion }, { request: { id_document_version: idVersion } }] },
    select: { user_email: true },
  });
  const signedSet = new Set(signed.map((r) => lower(r.user_email)));
  const alreadyRead = res.readers.map((r) => r.email).filter((e) => signedSet.has(lower(e)));
  return { res, alreadyRead };
}

/** VISTA PREVIA de la redivulgación: cuántos lectores y cuántos ya la habían leído (la alerta para Calidad). No guarda nada. */
export async function previewRedissemination(db: SgcDb, access: SgcCompanyAccess, input: SgcRedisseminationInput): Promise<SgcRedisseminationPreview> {
  if (!access.canQuality) throw new SgcError('Solo Aseguramiento de Calidad redivulga un documento.', 403);
  const { doc, version } = await redisseminationTarget(db, access, input.idDocument);
  const entries = redisseminationEntries(input.entries);
  const { res, alreadyRead } = await redisseminationReaders(db, access.idCompany, version.id_document_version, entries);
  const open = await db.sgcRequest.findFirst({ where: { id_document: doc.id_document, request_type: SGC_REDISSEMINATION_REQUEST_TYPE, status: { in: ['abierta', 'en_espera'] } }, select: { id_request: true } });
  return {
    idDocument: doc.id_document,
    code: doc.code,
    title: doc.title,
    versionNumber: version.version_number,
    readers: res.readers.length,
    alreadyRead: alreadyRead.length,
    alreadyReadEmails: alreadyRead.slice(0, 200),
    withoutAccess: res.withoutAccess.map((w) => w.email),
    outsideCompany: res.outsideCompany.map((w) => w.email),
    openRequest: open?.id_request ?? null,
  };
}

/**
 * Crea la REDIVULGACIÓN: una solicitud del flujo REDIV sobre la versión vigente,
 * con el alcance que define Calidad; la divulgación arranca de inmediato y
 * TODAS las personas del alcance reciben su lectura, aunque ya la hubieran
 * leído (si alguna ya la leyó, Calidad debe confirmarlo: `confirmRepeat`).
 */
export async function createRedissemination(db: SgcDb, notifier: SgcNotifier, access: SgcCompanyAccess, input: SgcRedisseminationInput, actor: SgcActor) {
  if (!access.canQuality) throw new SgcError('Solo Aseguramiento de Calidad redivulga un documento.', 403);
  const reason = text(input.reason, 'El motivo de la redivulgación', 2000, 10);
  const entries = redisseminationEntries(input.entries);
  const me = lower(actor.email);
  const { process, version: flowVersion } = await getCurrentFlowVersion(db, access.idCompany, SGC_REDISSEMINATION_FLOW_CODE).catch(() => {
    throw new SgcError('La redivulgación no está configurada en esta empresa (falta el flujo REDIV). Avise a Tecnología.', 409);
  });
  const def = await loadDefinition(db, flowVersion.id_flow_version);
  const notifications: SgcNotification[] = [];
  const result = await db.$transaction(async (tx) => {
    const { doc, version } = await redisseminationTarget(tx, access, input.idDocument);
    const open = await tx.sgcRequest.findFirst({ where: { id_document: doc.id_document, request_type: SGC_REDISSEMINATION_REQUEST_TYPE, status: { in: ['abierta', 'en_espera'] } } });
    if (open) throw new SgcError(`El documento ya tiene la redivulgación #${open.id_request} en curso: amplíe su alcance o ciérrela primero.`, 409);
    const { res, alreadyRead } = await redisseminationReaders(tx, access.idCompany, version.id_document_version, entries);
    if (res.readers.length === 0) throw new SgcError('El alcance no tiene lectores con acceso al SGC: amplíelo (departamentos, cargos o personas).');
    if (alreadyRead.length > 0 && input.confirmRepeat !== true) {
      throw new SgcError(`${alreadyRead.length} persona(s) del alcance ya leyeron y firmaron la versión ${version.version_number}: a todas les volverá a aparecer la lectura. Confírmelo para continuar.`, 409);
    }
    const request = await tx.sgcRequest.create({
      data: {
        id_company: access.idCompany,
        id_flow_process: process.id_flow_process,
        id_flow_version: flowVersion.id_flow_version,
        request_type: SGC_REDISSEMINATION_REQUEST_TYPE,
        subject: doc.title.slice(0, 300),
        description: reason,
        id_document: doc.id_document,
        id_document_version: version.id_document_version,
        controlled_pdf_status: 'generado',
        id_process_map: doc.id_process_map,
        id_document_type: doc.id_document_type,
        requires_training: false,
        requester_email: me,
        elaborator_email: me,
        status: 'abierta',
      },
      include: { documentType: true },
    });
    for (const e of entries) {
      await tx.sgcDisseminationScope.create({ data: { id_request: request.id_request, kind: e.kind, id_department: e.idDepartment, id_cargo: e.idCargo, user_email: e.userEmail, scope_key: scopeKey(e), added_by: me, change_reason: reason.slice(0, 1000), is_active: true } });
    }
    const start = firstTask(def);
    const startDef = await tx.sgcFlowTaskDef.findUniqueOrThrow({ where: { id_flow_version_task_key: { id_flow_version: flowVersion.id_flow_version, task_key: start.key } } });
    const now = new Date();
    const startTask = await tx.sgcTask.create({
      data: { id_request: request.id_request, id_flow_task_def: startDef.id_flow_task_def, task_key: start.key, name: start.name, step_order: start.stepOrder, status: 'resuelta', started_at: now, ended_at: now, resolved_by: me, resolution: 'Redivulgación registrada.' },
    });
    const repeatNote = alreadyRead.length
      ? `\n${alreadyRead.length} persona(s) ya habían leído y firmado la versión ${version.version_number} y la vuelven a tener pendiente (confirmado por ${me}).`
      : '';
    await addInteraction(tx, request.id_request, 'estado', me, `Redivulgación de ${doc.code} V${version.version_number} (versión vigente, sin versión nueva). Flujo «${process.name}» versión ${flowVersion.version_number}.\nMotivo: ${reason}${repeatNote}`, {
      idTask: startTask.id_task,
      meta: { idVersion: version.id_document_version, scope: entries.map(scopeKey), readers: res.readers.length, alreadyRead: alreadyRead.length },
    });
    const ctx: EngineCtx = { tx, request, def, notifications, actor, subjectLabel: `${doc.code} · ${doc.title}` };
    const next = resolveNextStep(def, start.key, 'aprobar', { requestType: SGC_REDISSEMINATION_REQUEST_TYPE, requiresTraining: false });
    if (next.kind !== 'task') throw new SgcError('El flujo REDIV no tiene el paso de divulgación.', 500);
    await activateTask(ctx, next.task, 1);
    await writeSgcAudit(tx, {
      idCompany: access.idCompany,
      actorEmail: actor.email,
      action: SGC_AUDIT_ACTIONS.solicitudCreada,
      entity: 'request',
      entityId: request.id_request,
      after: { requestType: SGC_REDISSEMINATION_REQUEST_TYPE, idDocument: doc.id_document, code: doc.code, idVersion: version.id_document_version, versionNumber: version.version_number, scope: entries.map(scopeKey), readers: res.readers.length, alreadyRead: alreadyRead.length, confirmRepeat: alreadyRead.length > 0, flowVersion: flowVersion.version_number },
      detail: reason.slice(0, 1000),
      ip: actor.ip,
      userAgent: actor.userAgent,
    });
    // La alerta a Calidad: a quién le vuelve a aparecer la lectura.
    if (alreadyRead.length) {
      const members = recipients(await getPoolMembers(tx, access.idCompany, 'SGC-VERIF-CALIDAD'), actor.email);
      if (members.length) {
        notifications.push({
          emails: members,
          payload: { title: SGC_NOTIFICATION_TITLES.avance, body: `#${request.id_request} · Redivulgación de ${doc.code} V${version.version_number}: a ${alreadyRead.length} persona(s) que ya la habían leído les vuelve a aparecer la lectura.`.slice(0, 300), url: requestUrl(request.id_request), tag: `sgc-request-${request.id_request}` },
        });
      }
    }
    return { idRequest: request.id_request, readers: res.readers.length, alreadyRead: alreadyRead.length };
  }, TX_OPTS);
  await send(notifier, notifications);
  return result;
}

// ---------------------------------------------------------------------------
// Decidir una tarea (aprobar / devolver); también desde Autorizaciones SGC
// ---------------------------------------------------------------------------

export interface SgcDecisionInput {
  decision: unknown;
  comment?: unknown;
  /** Si llega desde Autorizaciones SGC: el cupo exacto que se decide. */
  idAssignee?: number | null;
  /**
   * Sprint 3: firma electrónica ya REAUTENTICADA (la arma lib/sgc/db/signatures.ts).
   * Obligatoria para APROBAR (o enviar) un paso con firma; sin ella el motor lo rechaza.
   */
  signature?: SgcSignatureRequest | null;
  /** Sprint 3: respuestas de la lista de chequeo de Calidad (cupo del grupo de verificación). */
  checklist?: unknown;
  /** S15 (R15): al RECHAZAR la creación, el documento vigente que ya cubre el tema (opcional). */
  linkedDocumentId?: unknown;
}

function toAssigneeState(a: { id_task_assignee: number; user_email: string | null; pool_type_code: string | null; sign_order: number; status: string }): SgcAssigneeState {
  return { id: a.id_task_assignee, userEmail: a.user_email, poolTypeCode: a.pool_type_code, signOrder: a.sign_order, status: a.status as SgcAssigneeStatus };
}

async function assertReadyToSubmit(tx: Tx, request: RequestRow, def: SgcFlowDefinition, taskKey: string) {
  // Sprint 3: el borrador puede ser un archivo (Word .docx o PDF) o el editado en la app.
  const draftError = getDraftForSubmitError(await currentDraftInTx(tx, request.id_request));
  if (draftError) throw new SgcError(draftError, 409);
  for (const t of def.tasks.filter((x) => x.assignment === 'firmantes' && x.isEnabled)) {
    const n = await tx.sgcRequestSigner.count({ where: { id_request: request.id_request, step_key: t.key, is_active: true } });
    if (n === 0) throw new SgcError(requesterElaborates(def) ? `Asigne los firmantes de «${t.name}» (personas de su departamento) antes de enviar el documento.` : `Aseguramiento de Calidad debe asignar los firmantes de «${t.name}» antes de enviar el documento.`, 409);
  }
  const fields = def.formFields.filter((f) => f.taskKey === taskKey && f.required);
  if (fields.length) {
    const values = await tx.sgcFormValue.findMany({ where: { id_request: request.id_request, field: { task_key: taskKey } }, include: { field: true } });
    const have = new Set(values.filter((v) => v.value_text).map((v) => v.field.field_key));
    const missing = fields.filter((f) => !have.has(f.key));
    if (missing.length) throw new SgcError(`Complete: ${missing.map((f) => `«${f.label}»`).join(', ')}.`, 409);
  }
}

/** 2026-10-05: la primera tarea no se completa sin firmantes en cada paso de firma. */
export async function assertAssignmentComplete(tx: Tx, request: RequestRow, def: SgcFlowDefinition, taskName: string) {
  const signers = await tx.sgcRequestSigner.groupBy({ by: ['step_key'], where: { id_request: request.id_request, is_active: true }, _count: { _all: true } });
  // El alcance no se exige: si nadie lo define se toma el departamento dueño del proceso (SGC-REQ-053).
  const gaps = assignmentGaps(def, new Map(signers.map((g) => [g.step_key, g._count._all])), 0);
  if (gaps.length) throw new SgcError(`Antes de completar «${taskName}» falta seleccionar ${gaps.join(' y ')}.`, 409);
  // 2026-10-05: lo SUGERIDO por el solicitante no cuenta hasta que se confirme (o se reasigne).
  const pendingSigners = await tx.sgcRequestSigner.count({ where: { id_request: request.id_request, ...SGC_PENDING_SUGGESTION } });
  const pendingScope = await tx.sgcDisseminationScope.count({ where: { id_request: request.id_request, ...SGC_PENDING_SUGGESTION } });
  if (pendingSigners || pendingScope) throw new SgcError(`Hay firmantes o alcance SUGERIDOS sin confirmar: confírmelos o reasígnelos antes de completar «${taskName}».`, 409);
  // Al menos un aprobador de Calidad (PIC/S 6.6.4, 21 CFR 211.22): si la aprobación no trae el cupo fijo del grupo de Calidad, uno de los aprobadores debe ser de Calidad.
  for (const step of approvalStepsWithoutQualityPool(def)) {
    const emails = (await tx.sgcRequestSigner.findMany({ where: { id_request: request.id_request, step_key: step.key, is_active: true }, select: { user_email: true } })).map((x) => lower(x.user_email));
    const quality = emails.length
      ? await tx.subprocessUserCompany.count({ where: { subprocess: { subprocess_url: SGC_SUBPROCESS_URLS.calidad }, companyUser: { company: { id_company: request.id_company }, user: { isActive: true, email: { in: emails } } } } })
      : 0;
    if (quality === 0) throw new SgcError(`«${step.name}» necesita al menos un aprobador de Aseguramiento de Calidad.`, 409);
  }
}

export async function decideTask(db: SgcDb, notifier: SgcNotifier, idTask: number, input: SgcDecisionInput, actor: SgcActor) {
  const requested = input.decision === 'aprobar' || input.decision === 'devolver' || input.decision === 'rechazar' ? input.decision : null;
  if (!requested) throw new SgcError('Decisión inválida: aprobar, devolver o rechazar.');
  const comment = typeof input.comment === 'string' ? input.comment.trim().slice(0, 2000) : '';
  if (requested === 'devolver' && comment.length < 5) throw new SgcError('Escriba las observaciones de la devolución (mínimo 5 caracteres).');
  if (requested === 'rechazar' && comment.length < 5) throw new SgcError('Escriba el motivo del rechazo (mínimo 5 caracteres).');
  const me = lower(actor.email);
  const head = await db.sgcTask.findUnique({ where: { id_task: idTask }, select: { id_request: true } });
  if (!head) throw new SgcError('Tarea no encontrada.', 404);
  const notifications: SgcNotification[] = [];

  const result = await db.$transaction(async (tx) => {
    const request = await lockRequest(tx, head.id_request);
    const task = await tx.sgcTask.findUniqueOrThrow({ where: { id_task: idTask }, include: { assignees: true, taskDef: true } });
    if (request.status !== 'abierta') throw new SgcError('La solicitud no está abierta.', 409);
    if (task.status !== 'abierta') throw new SgcError('Esta tarea ya no está abierta.', 409);
    const def = await loadDefinition(tx, request.id_flow_version);
    const taskDef = def.tasks.find((t) => t.key === task.task_key);
    if (!taskDef) throw new SgcError('La tarea no existe en la versión del flujo.', 500);
    // S15 (R15): «rechazar» solo en un paso que lo define (la autorización de la creación). Desde
    // Autorizaciones SGC «rechazar» llega también en pasos que no lo tienen: ahí es devolver a elaboración.
    const hasReject = def.transitions.some((t) => t.from === task.task_key && t.action === 'rechazar');
    const decision: 'aprobar' | 'devolver' | 'rechazar' = requested === 'rechazar' && !hasReject ? 'devolver' : requested;
    const rejectReason = decision === 'rechazar' ? normalizeRejectionReason(comment) : '';
    if (decision === 'rechazar' && !rejectReason) throw new SgcError('Escriba el motivo del rechazo de la creación (mínimo 10 caracteres): queda en el historial y se le informa al solicitante.');
    // 2026-10-05: la primera tarea es la que selecciona firmantes y alcance; no se completa sin ellos.
    // S15 (DOC v7): los asigna el elaborador, así que se exigen al enviar la elaboración.
    const isFirstWork = assignmentStepKey(def, firstWorkTask(def)?.key ?? null) === task.task_key;
    const pools = await getPoolTypeCodes(tx, request.id_company, me);
    const states = task.assignees.map(toAssigneeState);
    // S15 (D15): si el solicitante es de Calidad, la AUTORIZACIÓN de su propia solicitud la decide otra persona de Calidad
    // (se valida antes de elegir el cupo: en el DOC v7 el solicitante también es el elaborador).
    if (taskDef.isAuthorization && taskDef.assignment === 'calidad') {
      const denial = creationAuthorizationDenial(me, request.requester_email);
      if (denial) throw new SgcError(denial, 403);
    }
    // Point 3 of the Quality exception was withdrawn (COD-14): elaboratorMayReview is always false.
    const selfReview = me === lower(request.elaborator_email) && signerStepKind(taskDef) === 'revision' ? elaboratorMayReview('revision', await segregationOf(tx, request)) : false;
    const chosen = pickAssigneeForDecision(states, (task.signing_mode as 'orden' | 'paralelo' | null) ?? null, { email: me, poolTypeCodes: pools }, {
      elaboratorEmail: request.elaborator_email,
      // La lectura («Leyó») no es revisión ni aprobación: el elaborador también lee.
      allowElaborator: taskDef.assignment === 'solicitante' || taskDef.assignment === 'elaborador' || taskDef.assignment === 'creador' || taskDef.assignment === 'alcance' || selfReview,
    });
    if (input.idAssignee && input.idAssignee !== chosen.id) {
      throw new SgcError('Esa autorización no es la que le corresponde decidir ahora (firma en orden).', 409);
    }
    // 2026-10-05: el solicitante y el elaborador nunca toman el cupo de GRUPO de un paso de firmantes
    // (verificación de Calidad). Un revisor SÍ puede tomarlo (revisor = aprobador permitido, 2026-09-30).
    const chosenRow = task.assignees.find((a) => a.id_task_assignee === chosen.id);
    if (taskDef.assignment === 'firmantes' && chosenRow && !chosenRow.user_email) {
      const denial = poolSlotRoleDenial(me, { requesterEmail: request.requester_email, elaboratorEmail: request.elaborator_email });
      if (denial) throw new SgcError(denial, 403);
    }
    // S15 (D18): quien ya decidió su cupo personal en esta tarea no toma también el cupo del grupo (el cierre de Calidad es de otra persona).
    if (taskDef.assignment !== 'firmantes' && chosenRow && !chosenRow.user_email && task.assignees.some((a) => a.user_email && lower(a.decided_by ?? a.user_email) === me && a.status === 'aprobado')) {
      throw new SgcError('Usted ya decidió en esta tarea: el cierre del grupo lo hace otra persona.', 403);
    }
    // COD-14 / URS-FLU-01: signing a review or approval step requires a person who signs no other step of the version.
    if (decision === 'aprobar' && taskDef.assignment === 'firmantes') await assertDistinctSignersPerStep(tx, request.id_request, def, taskDef, [me]);
    // Las condiciones previas de «enviar» se validan antes de registrar la decisión.
    if (!def.transitions.some((t) => t.from === task.task_key && t.action === decision)) {
      throw new SgcError(decision === 'devolver' ? 'Esta tarea no se puede devolver.' : 'Esta tarea no tiene a dónde avanzar.', 409);
    }
    // Sprint 10: con capacitación, la divulgación no abre sin el material (video y evaluación) registrado.
    if (taskDef.role === 'material' && decision === 'aprobar' && !(await tx.sgcTraining.findFirst({ where: { id_request: request.id_request } }))) {
      throw new SgcError('Registre primero el material de la capacitación (video o sesión y la evaluación en Microsoft Forms o Google Forms): la divulgación abre con él.', 409);
    }
    // Sprint 12: al APROBAR, la persona (titular o sustituto) debe seguir en la lista de aprobadores autorizados.
    if (decision === 'aprobar' && isApprovalStep(taskDef) && chosenRow?.user_email && !(await canApproveFor(tx, request, def, me, new Date()))) {
      throw new SgcError(
        requesterElaborates(def)
          ? 'Usted no está (o ya no está) en la lista de líderes que aprueban del departamento de quien elabora: Aseguramiento de Calidad puede asignar un sustituto autorizado.'
          : 'Usted no está (o ya no está) en la lista de aprobadores autorizados de este proceso: Aseguramiento de Calidad puede asignar un sustituto autorizado.',
        409
      );
    }
    // S15 (R15): el documento vigente que ya cubre el tema, si Calidad lo enlaza al rechazar la creación.
    let linkedDocument: { id: number; code: string | null; title: string } | null = null;
    if (decision === 'rechazar' && input.linkedDocumentId !== undefined && input.linkedDocumentId !== null && input.linkedDocumentId !== '') {
      const idDoc = Number(input.linkedDocumentId);
      const doc = Number.isInteger(idDoc) ? await tx.sgcDocument.findFirst({ where: { id_document: idDoc, id_company: request.id_company, status: 'vigente' } }) : null;
      if (!doc) throw new SgcError('El documento enlazado debe ser un documento VIGENTE de la empresa.', 409);
      linkedDocument = { id: doc.id_document, code: doc.code, title: doc.title };
    }
    const isSubmit = taskDef.assignment === 'elaborador' && decision === 'aprobar';
    if (isSubmit) await assertReadyToSubmit(tx, request, def, task.task_key);
    if (isFirstWork && decision === 'aprobar') await assertAssignmentComplete(tx, request, def, task.name);

    const now = input.signature?.now ?? new Date();
    const assignee = task.assignees.find((a) => a.id_task_assignee === chosen.id)!;

    // Sprint 3 — FIRMA ELECTRÓNICA PROPIA: aprobar (o enviar) un paso con firma exige firmar.
    const needsSignature = decision === 'aprobar' && Boolean(assignee.signature_meaning);
    if (needsSignature && !input.signature) {
      throw new SgcError(brandText('Este paso se aprueba con firma electrónica: use «Firmar» (contraseña de SynerLink y motivo).'), 409);
    }
    if (!needsSignature && input.signature) throw new SgcError('Esta decisión no lleva firma electrónica.', 409);
    // Lista de chequeo de Calidad: la responde el cupo del GRUPO de verificación de la tarea.
    // Se valida ANTES de firmar: con puntos que no cumplen no se aprueba (se devuelve).
    const chkFields = checklistFieldsFor(def.formFields, task.task_key);
    const isPoolSlot = !assignee.user_email && Boolean(assignee.pool_type_code);
    const withChecklist = chkFields.length > 0 && isPoolSlot && (decision === 'aprobar' || input.checklist !== undefined);
    if (withChecklist && decision === 'aprobar' && normalizeChecklist(chkFields, input.checklist).result !== 'conforme') {
      throw new SgcError('La lista de chequeo tiene puntos que NO CUMPLEN: devuelva el documento a elaboración con sus observaciones.', 409);
    }
    const signed = needsSignature
      ? await recordSignature(tx, { request, idTask, idTaskAssignee: chosen.id, expectedMeaning: assignee.signature_meaning, signature: input.signature!, actor })
      : null;
    let checklistResult: string | null = null;
    if (withChecklist) {
      const chk = await recordQualityCheck(tx, { request, idTask, idTaskAssignee: chosen.id, idSignature: signed?.idSignature ?? null, fields: chkFields, raw: input.checklist, actor, now });
      checklistResult = chk.result;
    }

    // Sprint 4: la firma «Leyó» cierra la lectura obligatoria de la persona.
    if (signed && assignee.signature_meaning === 'leyo') {
      await tx.sgcReadRecord.update({ where: { id_task_assignee: chosen.id }, data: { status: 'leido', signed_at: now, id_signature: signed.idSignature } });
    }

    await tx.sgcTaskAssignee.update({
      where: { id_task_assignee: chosen.id },
      data: {
        status: decision === 'aprobar' ? 'aprobado' : 'devuelto',
        decided_by: me,
        decided_at: now,
        comment: comment || null,
        ...(signed ? { signature_status: 'firmada', id_signature: signed.idSignature } : {}),
      },
    });
    await tx.sgcAuthorization.updateMany({
      where: { id_task_assignee: chosen.id, status: 'pendiente' },
      data: { status: authorizationStatusFor(decision === 'aprobar' ? 'aprobar' : 'devolver'), decided_by: me, decided_at: now, decision_comment: comment || null },
    });
    const mode = (task.signing_mode as 'orden' | 'paralelo' | null) ?? null;
    const after = task.assignees.map((a) => (a.id_task_assignee === chosen.id ? { ...toAssigneeState(a), status: (decision === 'aprobar' ? 'aprobado' : 'devuelto') as SgcAssigneeStatus } : toAssigneeState(a)));
    // RN 2026-10-02: en paralelo, una devolución espera a que respondan los demás firmantes.
    const outcome = taskOutcome(after, mode);
    const signText = describeSignaturePoint(assignee.signature_meaning, signed ? 'firmada' : assignee.signature_status);
    const verb = isSubmit
      ? 'Envió el documento'
      : decision === 'rechazar'
        ? 'NO autorizó la creación del documento'
        : assignee.signature_meaning === 'leyo'
        ? 'Leyó el documento hasta el final y firmó «Leído»'
        : assignee.signature_meaning === 'capacito'
          ? 'Cerró la capacitación'
          : decision === 'aprobar'
            ? 'Aprobó'
            : outcome === 'abierta'
              ? 'Devolvió con observaciones (vuelve a elaboración cuando respondan todos los firmantes)'
              : 'Devolvió a elaboración';
    const slotText = assignee.pool_type_code && !assignee.user_email ? ` como integrante del grupo ${assignee.pool_type_code}` : '';
    const signLines = signed
      ? `\nFirma electrónica: ${signText}. Motivo: ${signed.payload.reason}\nContenido firmado: ${signed.payload.content.name} · SHA-256 ${signed.payload.content.sha256}`
      : signText && decision === 'aprobar'
        ? `\nPunto de firma: ${signText}.`
        : '';
    const chkLine = checklistResult ? `\nLista de chequeo de Calidad: ${checklistResult === 'conforme' ? 'conforme' : 'NO conforme'}.` : '';
    const linkLine = linkedDocument ? `\nDocumento vigente que ya cubre el tema: ${linkedDocument.code ?? `#${linkedDocument.id}`} · ${linkedDocument.title}.` : '';
    await addInteraction(tx, request.id_request, decision === 'aprobar' ? 'decision' : 'devolucion', me, `${verb} en «${task.name}»${slotText}.${comment ? `\n${decision === 'devolver' ? 'Observaciones' : decision === 'rechazar' ? 'Motivo' : 'Comentario'}: ${comment}` : ''}${linkLine}${signLines}${chkLine}`, {
      idTask,
      meta: {
        decision,
        idAssignee: chosen.id,
        signature: signed ? { uid: signed.payload.uid, meaning: signed.payload.meaning, recordHash: signed.recordHash, contentSha256: signed.payload.content.sha256 } : { meaning: assignee.signature_meaning, status: assignee.signature_status },
        checklist: checklistResult,
        ...(linkedDocument ? { linkedDocument } : {}),
      },
    });

    const ctx: EngineCtx = { tx, request, def, notifications, actor, subjectLabel: request.subject };
    const condition = { requestType: request.request_type, requiresTraining: requiresTrainingOf(request) };
    let next: string = task.task_key;
    let published: SgcPublishResult | null = null;

    if (decision === 'rechazar') {
      // S15 (R15): Calidad NO autoriza la creación: la solicitud se CIERRA (cancelada) con su motivo, se anulan los demás
      // cupos pendientes y se avisa al solicitante. Queda en el historial y en la auditoría.
      const step = resolveNextStep(def, task.task_key, 'rechazar', condition);
      if (step.kind !== 'terminal') throw new SgcError('La definición no cierra la solicitud al rechazar.', 500);
      const resolution = `Creación NO autorizada por Aseguramiento de Calidad: ${rejectReason}${linkedDocument ? ` (ya existe ${linkedDocument.code ?? `#${linkedDocument.id}`} · ${linkedDocument.title})` : ''}`.slice(0, 1000);
      await tx.sgcTask.update({ where: { id_task: idTask }, data: { status: 'resuelta', ended_at: now, resolved_by: me, resolution } });
      const pendingIds = task.assignees.filter((a) => a.status === 'pendiente' && a.id_task_assignee !== chosen.id).map((a) => a.id_task_assignee);
      if (pendingIds.length) {
        await tx.sgcTaskAssignee.updateMany({ where: { id_task_assignee: { in: pendingIds } }, data: { status: 'anulado' } });
        await tx.sgcAuthorization.updateMany({ where: { id_task_assignee: { in: pendingIds }, status: 'pendiente' }, data: { status: 'anulada' } });
      }
      await tx.sgcRequest.update({ where: { id_request: request.id_request }, data: { status: step.status, cancel_reason: resolution, closed_by: me, closed_at: now, current_task_key: null } });
      await addInteraction(tx, request.id_request, 'cancelacion', me, `Solicitud cerrada: ${resolution}`, { idTask, meta: { rejected: true, linkedDocument } });
      notifications.push({
        emails: recipients([request.requester_email, request.elaborator_email], me),
        payload: { title: SGC_NOTIFICATION_TITLES.creacionNoAutorizada, body: `#${request.id_request} · ${request.subject} — ${rejectReason}`.slice(0, 400), url: requestUrl(request.id_request), tag: `sgc-request-${request.id_request}` },
      });
      next = step.status;
    } else if (outcome === 'abierta') {
      // En la divulgación cada lectura es independiente: no se re-notifica a los demás lectores.
      if (taskDef.assignment !== 'alcance') await notifyTurn(ctx, idTask, taskDef, after, mode);
      // 2026-10-03: aviso de avance de lectura por UMBRAL (una vez), en lugar de uno por cada lectura.
      else if (signed && assignee.signature_meaning === 'leyo') await checkReadThreshold(tx, request, idTask, taskDef.poolAuthorizationTypeCode, notifications, actor);
    } else if (outcome === 'resuelta') {
      // D9 (E2E 2026-10-10): con pocos lectores el umbral (90 %) coincide con el 100 %: el aviso sale también al completar.
      if (taskDef.assignment === 'alcance' && signed && assignee.signature_meaning === 'leyo') await checkReadThreshold(tx, request, idTask, taskDef.poolAuthorizationTypeCode, notifications, actor);
      const resolution = taskDef.assignment === 'alcance' ? 'Divulgación completa: todas las personas del alcance leyeron y firmaron.' : comment || `${task.name} aprobada.`;
      await tx.sgcTask.update({ where: { id_task: idTask }, data: { status: 'resuelta', ended_at: now, resolved_by: me, resolution } });
      ({ next, published } = await advanceAfterResolved(ctx, task.task_key, now, me));
    } else {
      // Devuelta: los demás cupos pendientes (solo EN ORDEN; en paralelo ya respondieron todos) se anulan
      // y se reabre la tarea destino en una ronda nueva con las observaciones de todos los que devolvieron.
      const observations = task.assignees
        .map((a) => (a.id_task_assignee === chosen.id ? { status: 'devuelto', by: me, text: comment } : { status: a.status, by: a.decided_by, text: a.comment }))
        .filter((o) => o.status === 'devuelto' && o.text);
      const resolution = (observations.length > 1 ? observations.map((o) => `${o.by}: ${o.text}`).join('\n') : (observations[0]?.text ?? comment)).slice(0, 2000);
      await tx.sgcTask.update({ where: { id_task: idTask }, data: { status: 'devuelta', ended_at: now, resolved_by: me, resolution } });
      const pendingIds = task.assignees.filter((a) => a.status === 'pendiente' && a.id_task_assignee !== chosen.id).map((a) => a.id_task_assignee);
      if (pendingIds.length) {
        await tx.sgcTaskAssignee.updateMany({ where: { id_task_assignee: { in: pendingIds } }, data: { status: 'anulado' } });
        await tx.sgcAuthorization.updateMany({ where: { id_task_assignee: { in: pendingIds }, status: 'pendiente' }, data: { status: 'anulada' } });
      }
      const step = resolveNextStep(def, task.task_key, 'devolver', condition);
      if (step.kind !== 'task') throw new SgcError('La definición no indica a dónde se devuelve.', 500);
      const round = (await tx.sgcTask.count({ where: { id_request: request.id_request, task_key: step.task.key } })) + 1;
      await activateTask(ctx, step.task, round);
      next = step.task.key;
      ctx.notifications.push({
        emails: recipients([request.elaborator_email, request.requester_email], me),
        payload: { title: SGC_NOTIFICATION_TITLES.devuelta, body: `#${request.id_request} · ${task.name} — ${resolution}`.slice(0, 400), url: requestUrl(request.id_request), tag: `sgc-request-${request.id_request}` },
      });
    }
    await writeSgcAudit(tx, {
      idCompany: request.id_company,
      actorEmail: me,
      action: SGC_AUDIT_ACTIONS.tareaDecision,
      entity: 'task',
      entityId: idTask,
      before: { status: 'abierta', assignee: chosen.id },
      after: { decision, outcome: decision === 'rechazar' ? 'rechazada' : outcome, next, signature: signed ? { status: 'firmada', uid: signed.payload.uid } : assignee.signature_status, checklist: checklistResult, published: published ? { code: published.code, version: published.versionNumber, obsolete: published.obsolete?.versionNumber ?? null } : null, ...(linkedDocument ? { linkedDocument } : {}) },
      detail: comment || null,
      ip: actor.ip,
      userAgent: actor.userAgent,
    });
    return {
      outcome: decision === 'rechazar' ? ('rechazada' as const) : outcome,
      next,
      idRequest: request.id_request,
      signatureUid: signed?.payload.uid ?? null,
      // Paso resuelto y su firma: «aprobo» resuelto ⇒ se genera el PDF controlado (signatures.ts).
      resolvedMeaning: outcome === 'resuelta' ? taskDef.signatureMeaning : null,
      published,
    };
  }, TX_OPTS);
  await send(notifier, notifications);
  return result;
}

// ---------------------------------------------------------------------------
// Firmantes (revisores/aprobadores), 2026-10-05: el solicitante (o el
// elaborador sin el permiso) los SUGIERE con la misma pantalla (filas con
// is_active = 0 y sin removed_at); quien ejecuta la primera tarea y/o Calidad
// (SGC_ASIGNACION_PERMISO) los confirma o los reasigna (is_active = 1). Solo
// los confirmados entran a las tareas.
// ---------------------------------------------------------------------------

export interface SgcSignersInput {
  stepKey: unknown;
  signers: unknown;
  mode?: unknown;
  reason?: unknown;
}

export async function setSigners(db: SgcDb, notifier: SgcNotifier, idRequest: number, input: SgcSignersInput, actor: SgcActor, access: SgcCompanyAccess | null = null) {
  const me = lower(actor.email);
  const stepKey = typeof input.stepKey === 'string' ? input.stepKey : '';
  const notifications: SgcNotification[] = [];
  const result = await db.$transaction(async (tx) => {
    const request = await lockRequest(tx, idRequest);
    if (request.status !== 'abierta') throw new SgcError('La solicitud no está abierta.', 409);
    const def = await loadDefinition(tx, request.id_flow_version);
    const assigner = await assignerOf(tx, request, def, me, access);
    const denial = assignmentDenial(def, assigner, sgcAssignmentPolicy());
    const suggesting = denial !== null;
    if (suggesting && !canSuggestParticipants(assigner)) throw new SgcError(denial, 403);
    const stepDef = def.tasks.find((t) => t.key === stepKey && t.assignment === 'firmantes');
    if (!stepDef) throw new SgcError('Ese paso no admite firmantes asignados.');
    if (suggesting && (await tx.sgcRequestSigner.count({ where: { id_request: idRequest, step_key: stepKey, is_active: true } }))) {
      throw new SgcError(`Los firmantes de «${stepDef.name}» ya están confirmados. ${denial}`, 403);
    }
    const eligible = new Set((await listEligibleUsers(tx, request.id_company)).map((u) => u.email));
    const desired = normalizeSigners(input.signers, { stepName: stepDef.name, elaboratorEmail: request.elaborator_email, requesterEmail: request.requester_email, eligibleEmails: eligible, kind: signerStepKind(stepDef), segregation: await segregationOf(tx, request) });
    // Sprint 12: en APROBACIÓN solo quedan (ni se sugieren) los aprobadores autorizados del proceso.
    // S15 (DOC v7, R17–R19): firmantes del departamento de quien elabora (revisor también de Calidad) y, con D16 encendida, líderes.
    await assertSignersAllowed(tx, request, def, stepDef, desired.map((d) => d.email), new Date());
    // COD-14: nobody signs two signature steps of the same version (the reviewer never approves).
    await assertDistinctSignersPerStep(tx, idRequest, def, stepDef, desired.map((d) => d.email));
    const modes = parseSigningModes(request.signing_modes_json);
    const currentMode = signingModeFor(stepDef, modes);
    const newMode = input.mode === 'orden' || input.mode === 'paralelo' ? input.mode : currentMode;
    if (suggesting) return suggestSigners(tx, request, stepDef, desired, input.mode, modes, me, actor);
    const everSet = (await tx.sgcRequestSigner.count({ where: { id_request: idRequest, step_key: stepKey, is_active: true } })) > 0;
    const reasonRaw = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (everSet && reasonRaw.length < 5) throw new SgcError('Escriba el motivo del cambio de firmantes (mínimo 5 caracteres).');
    const reason = reasonRaw || 'Asignación inicial de firmantes.';

    const openTask = await tx.sgcTask.findFirst({ where: { id_request: idRequest, task_key: stepKey, status: 'abierta' }, include: { assignees: true } });
    const active = await tx.sgcRequestSigner.findMany({ where: { id_request: idRequest, step_key: stepKey, is_active: true }, orderBy: { sign_order: 'asc' } });
    const decidedEmails = new Set((openTask?.assignees ?? []).filter((a) => a.user_email && (a.status === 'aprobado' || a.status === 'devuelto')).map((a) => lower(a.user_email)));
    const plan = planSignerChange(
      active.map((s) => ({ email: lower(s.user_email), order: s.sign_order, decided: decidedEmails.has(lower(s.user_email)) })),
      desired
    );
    // El modo elegido en el documento se guarda explícitamente (trazabilidad), aunque coincida con el de la definición.
    const modeRecorded = modes[stepKey] === newMode;
    const pendingSugg = await tx.sgcRequestSigner.findMany({ where: { id_request: idRequest, step_key: stepKey, ...SGC_PENDING_SUGGESTION } });
    if (plan.unchanged && newMode === currentMode && (modeRecorded || !newMode) && pendingSugg.length === 0) return { changed: false };
    const now = new Date();
    // Reasignar: lo sugerido de este paso se reemplaza por la selección definitiva (queda en el historial).
    if (pendingSugg.length) {
      await tx.sgcRequestSigner.updateMany({ where: { id_request: idRequest, step_key: stepKey, ...SGC_PENDING_SUGGESTION }, data: { removed_by: me, removed_at: now, change_reason: `Sugerencia reasignada: ${reason}`.slice(0, 1000) } });
    }
    for (const email of plan.remove) {
      await tx.sgcRequestSigner.updateMany({ where: { id_request: idRequest, step_key: stepKey, user_email: email, is_active: true }, data: { is_active: false, removed_by: me, removed_at: now, change_reason: reason } });
    }
    for (const s of plan.add) {
      await tx.sgcRequestSigner.create({ data: { id_request: idRequest, step_key: stepKey, user_email: s.email, sign_order: s.order, added_by: me, change_reason: reason } });
    }
    for (const s of plan.reorder) {
      await tx.sgcRequestSigner.updateMany({ where: { id_request: idRequest, step_key: stepKey, user_email: s.email, is_active: true }, data: { sign_order: s.order, change_reason: reason } });
    }
    if (newMode && !modeRecorded) {
      await tx.sgcRequest.update({ where: { id_request: idRequest }, data: { signing_modes_json: JSON.stringify({ ...modes, [stepKey]: newMode }) } });
    }
    // Si el paso está en curso, se ajustan sus cupos pendientes (lo decidido se conserva).
    if (openTask) {
      const point = signaturePointFor(stepDef.signatureMeaning);
      // Sprint 12: quitar al titular también anula el cupo pendiente de su sustituto.
      const removed = openTask.assignees.filter((a) => a.status === 'pendiente' && ((a.user_email && plan.remove.includes(lower(a.user_email))) || (a.on_behalf_of && plan.remove.includes(lower(a.on_behalf_of)))));
      if (removed.length) {
        await tx.sgcTaskAssignee.updateMany({ where: { id_task_assignee: { in: removed.map((a) => a.id_task_assignee) } }, data: { status: 'reemplazado' } });
        await tx.sgcAuthorization.updateMany({ where: { id_task_assignee: { in: removed.map((a) => a.id_task_assignee) }, status: 'pendiente' }, data: { status: 'anulada' } });
      }
      const authType = stepDef.isAuthorization && stepDef.authorizationTypeCode
        ? await tx.sgcAuthorizationType.findUnique({ where: { id_company_code: { id_company: request.id_company, code: stepDef.authorizationTypeCode } } })
        : null;
      for (const s of plan.add) {
        const a = await tx.sgcTaskAssignee.create({ data: { id_task: openTask.id_task, user_email: s.email, sign_order: s.order, status: 'pendiente', signature_status: point.signatureStatus, signature_meaning: point.signatureMeaning } });
        if (authType) await tx.sgcAuthorization.create({ data: { id_company: request.id_company, id_authorization_type: authType.id_authorization_type, id_request: idRequest, id_task_assignee: a.id_task_assignee, assigned_email: s.email } });
      }
      for (const s of desired) {
        await tx.sgcTaskAssignee.updateMany({ where: { id_task: openTask.id_task, user_email: s.email, status: 'pendiente' }, data: { sign_order: s.order } });
      }
      // El cupo del grupo de verificación siempre va al final.
      await tx.sgcTaskAssignee.updateMany({ where: { id_task: openTask.id_task, user_email: null, status: 'pendiente' }, data: { sign_order: desired.length + 1 } });
      if (newMode !== currentMode) await tx.sgcTask.update({ where: { id_task: openTask.id_task }, data: { signing_mode: newMode } });
      const fresh = await tx.sgcTaskAssignee.findMany({ where: { id_task: openTask.id_task } });
      const beforeTurn = new Set(assigneesInTurn(openTask.assignees.map(toAssigneeState), currentMode).map((a) => a.id));
      const nowTurn = assigneesInTurn(fresh.map(toAssigneeState), newMode).filter((a) => !beforeTurn.has(a.id));
      await notifyTurn({ tx, request, def, notifications, actor, subjectLabel: request.subject }, openTask.id_task, stepDef, nowTurn, 'paralelo');
    }
    const before = { signers: active.map((s) => ({ email: lower(s.user_email), order: s.sign_order })), mode: currentMode };
    const after = { signers: desired, mode: newMode };
    const lines = [
      ...plan.add.map((s) => `+ ${s.email} (orden ${s.order})`),
      ...plan.remove.map((e) => `− ${e}`),
      ...plan.reorder.map((s) => `↕ ${s.email} → orden ${s.order}`),
      ...(newMode && (newMode !== currentMode || !modeRecorded) ? [`Modo de firma: ${newMode === 'orden' ? 'en orden' : 'en paralelo'}`] : []),
      ...(pendingSugg.length ? [`Reemplaza lo sugerido: ${pendingSugg.map((x) => x.user_email).join(', ')}`] : []),
    ];
    await addInteraction(tx, idRequest, 'firmantes', me, `${everSet ? 'Cambió' : 'Asignó'} los firmantes de «${stepDef.name}».\n${lines.join('\n')}\nMotivo: ${reason}`, { meta: { stepKey, before, after } });
    await writeSgcAudit(tx, {
      idCompany: request.id_company,
      actorEmail: me,
      action: SGC_AUDIT_ACTIONS.firmantesCambiados,
      entity: 'request',
      entityId: idRequest,
      before: { ...before, suggested: pendingSugg.map((x) => lower(x.user_email)) },
      after: { stepKey, ...after, status: 'confirmado' },
      detail: reason,
      ip: actor.ip,
      userAgent: actor.userAgent,
    });
    return { changed: true };
  }, TX_OPTS);
  await send(notifier, notifications);
  return result;
}

/** Datos para decidir si la persona selecciona (confirma) o solo sugiere. */
async function assignerOf(tx: Tx, request: { id_request: number; id_company: number; requester_email: string; elaborator_email: string }, def: SgcFlowDefinition, me: string, access: SgcCompanyAccess | null): Promise<SgcAssignerInput> {
  const firstKey = firstWorkTask(def)?.key ?? '';
  const firstTasks = await tx.sgcTask.findMany({ where: { id_request: request.id_request, task_key: firstKey }, include: { assignees: true } });
  return {
    email: me,
    isQuality: Boolean(access && access.idCompany === request.id_company && access.canQuality),
    poolTypeCodes: await getPoolTypeCodes(tx, request.id_company, me),
    requesterEmail: request.requester_email,
    elaboratorEmail: request.elaborator_email,
    firstTaskPeople: firstTaskPeopleOf(def, firstTasks),
  };
}

/** SUGERENCIA del solicitante: filas inactivas (pendientes de confirmar); no entran a ninguna tarea. */
async function suggestSigners(
  tx: Tx,
  request: RequestRow,
  stepDef: SgcTaskDefinition,
  desired: { email: string; order: number }[],
  rawMode: unknown,
  modes: Record<string, 'orden' | 'paralelo'>,
  me: string,
  actor: SgcActor
) {
  const idRequest = request.id_request;
  const pending = await tx.sgcRequestSigner.findMany({ where: { id_request: idRequest, step_key: stepDef.key, ...SGC_PENDING_SUGGESTION }, orderBy: { sign_order: 'asc' } });
  const currentMode = signingModeFor(stepDef, modes);
  const newMode = rawMode === 'orden' || rawMode === 'paralelo' ? rawMode : currentMode;
  const same = pending.length === desired.length && pending.every((p, i) => lower(p.user_email) === desired[i].email);
  if (same && newMode === currentMode) return { changed: false, suggested: true };
  const now = new Date();
  if (pending.length) {
    await tx.sgcRequestSigner.updateMany({ where: { id_request: idRequest, step_key: stepDef.key, ...SGC_PENDING_SUGGESTION }, data: { removed_by: me, removed_at: now, change_reason: 'Sugerencia reemplazada por una nueva sugerencia.' } });
  }
  for (const d of desired) {
    await tx.sgcRequestSigner.create({ data: { id_request: idRequest, step_key: stepDef.key, user_email: d.email, sign_order: d.order, is_active: false, added_by: me, change_reason: 'Sugerencia (pendiente de confirmación).' } });
  }
  if (newMode && newMode !== currentMode) {
    await tx.sgcRequest.update({ where: { id_request: idRequest }, data: { signing_modes_json: JSON.stringify({ ...modes, [stepDef.key]: newMode }) } });
  }
  const lines = desired.map((d) => `+ ${d.email} (orden ${d.order})`);
  await addInteraction(tx, idRequest, 'firmantes', me, `Sugirió los firmantes de «${stepDef.name}» (SUGERIDO: queda pendiente de que lo confirme quien ejecuta la primera tarea y/o Aseguramiento de Calidad).\n${lines.join('\n')}${newMode ? `\nModo de firma sugerido: ${newMode === 'orden' ? 'en orden' : 'en paralelo'}` : ''}`, {
    meta: { stepKey: stepDef.key, suggested: desired, mode: newMode, replaced: pending.map((p) => lower(p.user_email)) },
  });
  await writeSgcAudit(tx, {
    idCompany: request.id_company,
    actorEmail: me,
    action: SGC_AUDIT_ACTIONS.firmantesCambiados,
    entity: 'request',
    entityId: idRequest,
    before: { suggested: pending.map((p) => lower(p.user_email)) },
    after: { stepKey: stepDef.key, suggested: desired, mode: newMode, status: 'sugerido' },
    detail: 'Sugerencia del solicitante (pendiente de confirmación).',
    ip: actor.ip,
    userAgent: actor.userAgent,
  });
  return { changed: true, suggested: true };
}

/**
 * «Aprobar la sugerencia» con un clic: quien ejecuta la primera tarea y/o
 * Calidad confirma TODO lo sugerido (firmantes de cada paso y alcance). Se
 * vuelve a validar la segregación (ni el solicitante ni el elaborador como
 * firmantes; el revisor sí puede ser aprobador) y queda en el historial y la auditoría.
 */
export async function confirmSuggestions(db: SgcDb, notifier: SgcNotifier, idRequest: number, actor: SgcActor, access: SgcCompanyAccess | null) {
  const me = lower(actor.email);
  return db.$transaction(async (tx) => {
    const request = await lockRequest(tx, idRequest);
    if (request.status !== 'abierta') throw new SgcError('La solicitud no está abierta.', 409);
    const def = await loadDefinition(tx, request.id_flow_version);
    assertCanAssignParticipants(def, await assignerOf(tx, request, def, me, access), sgcAssignmentPolicy());
    const pending = await tx.sgcRequestSigner.findMany({ where: { id_request: idRequest, ...SGC_PENDING_SUGGESTION }, orderBy: [{ step_key: 'asc' }, { sign_order: 'asc' }] });
    const pendingScope = await tx.sgcDisseminationScope.findMany({ where: { id_request: idRequest, ...SGC_PENDING_SUGGESTION } });
    // Sprint 10: la capacitación sugerida por el solicitante se confirma junto con firmantes y alcance.
    const pendingTraining = request.requires_training === null && typeof request.requires_training_suggested === 'boolean';
    if (pending.length === 0 && pendingScope.length === 0 && !pendingTraining) throw new SgcError('No hay firmantes, alcance ni capacitación sugeridos por confirmar.', 409);
    const active = await tx.sgcRequestSigner.findMany({ where: { id_request: idRequest, is_active: true } });
    const eligible = new Set((await listEligibleUsers(tx, request.id_company)).map((u) => u.email));
    const segregation = await segregationOf(tx, request);
    const finalByStep = new Map<string, { email: string; stepKey: string }[]>();
    for (const r of [...active, ...pending]) {
      const list = finalByStep.get(r.step_key) ?? [];
      list.push({ email: lower(r.user_email), stepKey: r.step_key });
      finalByStep.set(r.step_key, list);
    }
    for (const [stepKey, list] of finalByStep) {
      const stepDef = def.tasks.find((t) => t.key === stepKey && t.assignment === 'firmantes');
      if (!stepDef) throw new SgcError(`El paso ${stepKey} no admite firmantes.`, 409);
      if (await tx.sgcTask.findFirst({ where: { id_request: idRequest, task_key: stepKey, status: 'abierta' } })) throw new SgcError(`«${stepDef.name}» ya está en curso: reasigne a las personas en lugar de confirmar.`, 409);
      normalizeSigners(list.map((x) => x.email), { stepName: stepDef.name, elaboratorEmail: request.elaborator_email, requesterEmail: request.requester_email, eligibleEmails: eligible, kind: signerStepKind(stepDef), segregation });
      // Sprint 12: lo sugerido para APROBACIÓN se confirma solo si son aprobadores autorizados (S15: o del departamento, DOC v7).
      await assertSignersAllowed(tx, request, def, stepDef, list.map((x) => x.email), new Date());
      // COD-14: checked against the final lists of every step (active plus confirmed suggestions).
      const finalEmails = new Map([...finalByStep].map(([k, v]) => [k, v.map((x) => x.email)] as const));
      await assertDistinctSignersPerStep(tx, idRequest, def, stepDef, list.map((x) => x.email), finalEmails);
    }
    const now = new Date();
    // El orden de lo confirmado sigue al de lo que ya estaba activo.
    for (const [stepKey] of finalByStep) {
      const base = active.filter((a) => a.step_key === stepKey).length;
      const rows = pending.filter((p) => p.step_key === stepKey);
      for (const [i, r] of rows.entries()) {
        await tx.sgcRequestSigner.update({ where: { id_request_signer: r.id_request_signer }, data: { is_active: true, sign_order: base + i + 1, change_reason: `Sugerencia de ${r.added_by} confirmada por ${me}.`.slice(0, 1000) } });
      }
    }
    for (const r of pendingScope) {
      await tx.sgcDisseminationScope.update({ where: { id_scope: r.id_scope }, data: { is_active: true, change_reason: `${r.change_reason ?? ''} · confirmada por ${me}`.slice(0, 1000) } });
    }
    if (pendingTraining) {
      await tx.sgcRequest.update({ where: { id_request: idRequest }, data: { requires_training: request.requires_training_suggested, training_confirmed_by: me, training_confirmed_at: now } });
    }
    const lines = [
      ...pending.map((p) => `✓ ${def.tasks.find((t) => t.key === p.step_key)?.name ?? p.step_key}: ${p.user_email} (sugerido por ${p.added_by})`),
      ...pendingScope.map((r) => `✓ Alcance: ${r.scope_key} (sugerido por ${r.added_by})`),
      ...(pendingTraining ? [`✓ Capacitación: ${request.requires_training_suggested ? 'sí' : 'no'} (sugerida por ${request.requester_email})`] : []),
    ];
    await addInteraction(tx, idRequest, 'firmantes', me, `Confirmó la sugerencia de firmantes y alcance.\n${lines.join('\n')}`, {
      meta: { confirmed: { signers: pending.map((p) => ({ stepKey: p.step_key, email: lower(p.user_email), suggestedBy: p.added_by })), scope: pendingScope.map((r) => r.scope_key) } },
    });
    await writeSgcAudit(tx, {
      idCompany: request.id_company,
      actorEmail: me,
      action: SGC_AUDIT_ACTIONS.firmantesCambiados,
      entity: 'request',
      entityId: idRequest,
      before: { status: 'sugerido', signers: pending.map((p) => ({ stepKey: p.step_key, email: lower(p.user_email), suggestedBy: p.added_by })), scope: pendingScope.map((r) => r.scope_key), ...(pendingTraining ? { requiresTraining: request.requires_training_suggested } : {}) },
      after: { status: 'confirmado' },
      detail: 'Confirmación de la sugerencia del solicitante.',
      ip: actor.ip,
      userAgent: actor.userAgent,
    });
    return { confirmed: pending.length, confirmedScope: pendingScope.length, confirmedTraining: pendingTraining };
  }, TX_OPTS);
}

// ---------------------------------------------------------------------------
// Reasignar una tarea de un solo responsable (elaboración)
// ---------------------------------------------------------------------------

export async function reassignTask(
  db: SgcDb,
  notifier: SgcNotifier,
  access: SgcCompanyAccess | null,
  idTask: number,
  input: { toEmail: unknown; reason: unknown },
  actor: SgcActor
) {
  const me = lower(actor.email);
  const to = lower(typeof input.toEmail === 'string' ? input.toEmail : '');
  const reason = text(input.reason, 'El motivo de la reasignación', 1000, 5);
  const head = await db.sgcTask.findUnique({ where: { id_task: idTask }, select: { id_request: true } });
  if (!head) throw new SgcError('Tarea no encontrada.', 404);
  const notifications: SgcNotification[] = [];
  const result = await db.$transaction(async (tx) => {
    const request = await lockRequest(tx, head.id_request);
    const task = await tx.sgcTask.findUniqueOrThrow({ where: { id_task: idTask }, include: { assignees: true, taskDef: true } });
    if (request.status !== 'abierta' || task.status !== 'abierta') throw new SgcError('La tarea no está abierta.', 409);
    // 2026-10-13 (prod): reasignar la divulgación dejaba la lectura «reemplazada» y «Leído» deshabilitado.
    if (task.taskDef.assignment === 'alcance') throw new SgcError('La divulgación no se reasigna: cada persona del alcance firma su propia lectura. Calidad ajusta el alcance.', 409);
    if (task.taskDef.multi_assignee || task.taskDef.assignment === 'calidad') throw new SgcError('En los pasos con firmantes el elaborador cambia a las personas (no se reasigna la tarea).', 409);
    const current = task.assignees.find((a) => a.status === 'pendiente');
    if (!current) throw new SgcError('La tarea no tiene un responsable pendiente.', 409);
    const isElaboration = task.taskDef.assignment === 'elaborador';
    const isRequester = me === lower(request.requester_email);
    const flowDef = await loadDefinition(tx, request.id_flow_version);
    const v7 = requesterElaborates(flowDef);
    // 2026-10-05: la elaboración la redirige el elaborador actual o Calidad, nunca el solicitante
    // (sería elegir al elaborador por la puerta de atrás), y nunca queda en el solicitante.
    // S15 (DOC v7, D15): el solicitante elabora; redirigir la elaboración es solo una EXCEPCIÓN de Calidad, con motivo.
    const allowed = isElaboration
      ? v7
        ? Boolean(access?.canQuality)
        : me === lower(current.user_email) || (Boolean(access?.canQuality) && !isRequester)
      : me === lower(current.user_email) || isRequester || Boolean(access?.canQuality);
    if (!allowed) {
      throw new SgcError(
        isElaboration
          ? v7
            ? 'En este flujo quien hace la solicitud elabora su documento: solo Aseguramiento de Calidad redirige la elaboración, como excepción y con motivo.'
            : 'La elaboración la reasigna el elaborador actual o Aseguramiento de Calidad; quien hace la solicitud no elige al elaborador.'
          : 'Solo el responsable actual, el solicitante o Aseguramiento de Calidad reasignan esta tarea.',
        403
      );
    }
    // Excepción de Calidad (2026-10-13, punto 1): el solicitante SÍ puede quedar como elaborador si es de Calidad.
    // S15 (DOC v7, D15): sin esa restricción: el solicitante de cualquier área elabora.
    const segregation = isElaboration ? await segregationOf(tx, request) : null;
    if (isElaboration && !v7 && !requesterMayElaborate(to, request.requester_email, segregation!.quality)) {
      throw new SgcError('Quien hace la solicitud no puede quedar como elaborador de su propia solicitud (solo se permite a Aseguramiento de Calidad).', 409);
    }
    if (to === lower(current.user_email)) throw new SgcError('La tarea ya está asignada a esa persona.');
    const eligible = new Set((await listEligibleUsers(tx, request.id_company)).map((u) => u.email));
    if (!eligible.has(to)) throw new SgcError(`${to} no tiene permiso de gestión documental en el SGC de esta empresa.`);
    if (task.taskDef.assignment === 'elaborador') {
      // Quien pasa a elaborar no puede seguir como firmante de lo suyo, salvo la revisión de Calidad habilitada (punto 3).
      const signerRows = await tx.sgcRequestSigner.findMany({ where: { id_request: request.id_request, user_email: to, is_active: true }, select: { step_key: true } });
      if (signerRows.length) {
        const asElaborator: SgcSegregationContext = { ...segregation!, elaboratorEmail: to };
        const blocked = signerRows.some((r) => signerSegregationDenial(to, signerStepKind(flowDef.tasks.find((t) => t.key === r.step_key)), r.step_key, asElaborator) !== null);
        if (blocked) throw new SgcError('Esa persona es firmante del documento: el elaborador no puede revisar ni aprobar su propio documento.', 409);
      }
      await tx.sgcRequest.update({ where: { id_request: request.id_request }, data: { elaborator_email: to } });
    }
    await tx.sgcTaskAssignee.update({ where: { id_task_assignee: current.id_task_assignee }, data: { status: 'reemplazado', decided_by: me, decided_at: new Date(), comment: `Reasignada: ${reason}` } });
    const created = await tx.sgcTaskAssignee.create({
      data: { id_task: idTask, user_email: to, sign_order: current.sign_order, status: 'pendiente', signature_status: current.signature_status, signature_meaning: current.signature_meaning },
    });
    await addInteraction(tx, request.id_request, 'reasignacion', me, `Reasignó «${task.name}» de ${current.user_email} a ${to}.\nMotivo: ${reason}`, { idTask, meta: { from: current.user_email, to } });
    await writeSgcAudit(tx, { idCompany: request.id_company, actorEmail: me, action: SGC_AUDIT_ACTIONS.tareaReasignada, entity: 'task', entityId: idTask, before: { assignee: current.user_email }, after: { assignee: to }, detail: reason, ip: actor.ip, userAgent: actor.userAgent });
    await notifyTurn({ tx, request, def: flowDef, notifications, actor, subjectLabel: request.subject }, idTask, { name: task.name, isAuthorization: false }, [toAssigneeState(created)], null);
    return { idAssignee: created.id_task_assignee };
  }, TX_OPTS);
  await send(notifier, notifications);
  return result;
}

// ---------------------------------------------------------------------------
// Sprint 12: FIRMANTE SUSTITUTO (R12) — solo el grupo exclusivo SGC-SUSTITUTOS
// ---------------------------------------------------------------------------

/**
 * Asigna un SUSTITUTO a un cupo PENDIENTE de un paso con firmantes (titular
 * ausente). Solo el grupo exclusivo SGC-SUSTITUTOS (María Camila y su
 * suplente, D8), con motivo y periodo de ausencia. El sustituto cumple las
 * mismas reglas que un firmante (segregación; en aprobación, aprobador
 * autorizado). El cupo del titular queda «reemplazado» (y su autorización
 * anulada); el nuevo cupo conserva el orden y lleva on_behalf_of, así la firma
 * queda «Firmó X en sustitución de Y» en el registro, el PDF y el manifiesto.
 * La lista de firmantes del documento NO cambia: si el paso vuelve a
 * empezar (devolución), el cupo vuelve al titular.
 */
export async function assignSubstitute(db: SgcDb, notifier: SgcNotifier, idTask: number, raw: unknown, actor: SgcActor) {
  const me = lower(actor.email);
  const idTaskAssignee = Number((raw as { idAssignee?: unknown } | null)?.idAssignee);
  if (!Number.isInteger(idTaskAssignee) || idTaskAssignee < 1) throw new SgcError('Indique el cupo (firmante) que se sustituye.');
  const input = normalizeSubstitution(raw);
  const head = await db.sgcTaskAssignee.findUnique({ where: { id_task_assignee: idTaskAssignee }, select: { id_task: true, task: { select: { id_request: true } } } });
  if (!head || head.id_task !== idTask) throw new SgcError('Cupo no encontrado.', 404);
  const notifications: SgcNotification[] = [];
  const result = await db.$transaction(async (tx) => {
    const request = await lockRequest(tx, head.task.id_request);
    if (!(await isSubstituteAssigner(tx, request.id_company, me))) {
      throw new SgcError('Solo el grupo exclusivo de Calidad «Firmantes sustitutos» (SGC-SUSTITUTOS) asigna un firmante sustituto.', 403);
    }
    const slot = await tx.sgcTaskAssignee.findUniqueOrThrow({ where: { id_task_assignee: idTaskAssignee }, include: { task: { include: { assignees: true, taskDef: true } } } });
    const task = slot.task;
    if (request.status !== 'abierta' || task.status !== 'abierta') throw new SgcError('La tarea no está abierta.', 409);
    if (task.taskDef.assignment !== 'firmantes') throw new SgcError('El sustituto se asigna en los pasos de revisión o aprobación (en elaboración se reasigna la tarea).', 409);
    if (slot.status !== 'pendiente' || !slot.user_email) throw new SgcError('Solo se sustituye a una persona con su firma PENDIENTE (no un cupo de grupo ni una firma ya decidida).', 409);
    const def = await loadDefinition(tx, request.id_flow_version);
    const stepDef = def.tasks.find((t) => t.key === task.task_key);
    if (!stepDef) throw new SgcError('La tarea no existe en la versión del flujo.', 500);
    // El titular es la persona a la que se sustituye (si el cupo ya era de un sustituto, el titular original).
    const original = lower(slot.on_behalf_of ?? slot.user_email);
    const now = new Date();
    const approverCheck = await substituteApproverCheck(tx, request, def, stepDef, input.toEmail, now);
    // Quality exception (2026-10-13): in REVIEW, a Quality requester may substitute (the elaborator never, COD-14).
    const exempt = signerStepKind(stepDef) === 'revision' ? new Set(reviewExemptions(await segregationOf(tx, request))) : new Set<string>();
    const denial = substitutionDenial(input.toEmail, {
      originalEmail: original,
      requesterEmail: exempt.has(lower(request.requester_email)) ? '' : request.requester_email,
      elaboratorEmail: exempt.has(lower(request.elaborator_email)) ? '' : request.elaborator_email,
      taskPeople: task.assignees.filter((a) => a.user_email && a.status !== 'reemplazado' && a.status !== 'anulado').map((a) => a.user_email!),
      eligible: new Set((await listEligibleUsers(tx, request.id_company)).map((u) => u.email)),
      mustBeAuthorizedApprover: approverCheck.mustBeAuthorizedApprover,
      isAuthorizedApprover: approverCheck.isAuthorizedApprover,
    });
    if (denial) throw new SgcError(denial, 409);
    // COD-14: the substitute cannot be someone who signs (or already signed) another step of the same version.
    await assertDistinctSignersPerStep(tx, request.id_request, def, stepDef, [input.toEmail]);

    await tx.sgcTaskAssignee.update({ where: { id_task_assignee: slot.id_task_assignee }, data: { status: 'reemplazado', decided_by: me, decided_at: now, comment: `Sustituido por ${input.toEmail}: ${input.reason}`.slice(0, 2000) } });
    await tx.sgcAuthorization.updateMany({ where: { id_task_assignee: slot.id_task_assignee, status: 'pendiente' }, data: { status: 'anulada' } });
    const created = await tx.sgcTaskAssignee.create({
      data: { id_task: task.id_task, user_email: input.toEmail, sign_order: slot.sign_order, status: 'pendiente', signature_status: slot.signature_status, signature_meaning: slot.signature_meaning, on_behalf_of: original },
    });
    const authType = stepDef.isAuthorization && stepDef.authorizationTypeCode
      ? await tx.sgcAuthorizationType.findUnique({ where: { id_company_code: { id_company: request.id_company, code: stepDef.authorizationTypeCode } } })
      : null;
    if (authType) await tx.sgcAuthorization.create({ data: { id_company: request.id_company, id_authorization_type: authType.id_authorization_type, id_request: request.id_request, id_task_assignee: created.id_task_assignee, assigned_email: input.toEmail } });
    await tx.sgcSignerSubstitution.create({
      data: {
        id_company: request.id_company,
        id_request: request.id_request,
        id_task: task.id_task,
        step_key: task.task_key,
        id_task_assignee_original: slot.id_task_assignee,
        id_task_assignee_new: created.id_task_assignee,
        original_email: original,
        substitute_email: input.toEmail,
        reason: input.reason,
        absence_from: input.absenceFrom,
        absence_to: input.absenceTo,
        assigned_by: me,
        assigned_at: now,
      },
    });
    const period = input.absenceFrom || input.absenceTo ? `\nAusencia: ${input.absenceFrom?.toISOString().slice(0, 10) ?? '¿?'} a ${input.absenceTo?.toISOString().slice(0, 10) ?? '¿?'}` : '';
    await addInteraction(tx, request.id_request, 'reasignacion', me, `Asignó a ${input.toEmail} como SUSTITUTO de ${original} en «${task.name}» (firmará en sustitución).${period}\nMotivo: ${input.reason}`, {
      idTask: task.id_task,
      meta: { substitution: { from: original, to: input.toEmail, absenceFrom: input.absenceFrom?.toISOString().slice(0, 10) ?? null, absenceTo: input.absenceTo?.toISOString().slice(0, 10) ?? null } },
    });
    await writeSgcAudit(tx, {
      idCompany: request.id_company,
      actorEmail: me,
      action: SGC_AUDIT_ACTIONS.firmanteSustituido,
      entity: 'task_assignee',
      entityId: created.id_task_assignee,
      before: { idTaskAssignee: slot.id_task_assignee, email: slot.user_email, onBehalfOf: slot.on_behalf_of },
      after: { idTaskAssignee: created.id_task_assignee, email: input.toEmail, onBehalfOf: original, stepKey: task.task_key },
      detail: input.reason,
      ip: actor.ip,
      userAgent: actor.userAgent,
    });
    const fresh = await tx.sgcTaskAssignee.findMany({ where: { id_task: task.id_task } });
    const inTurn = assigneesInTurn(fresh.map(toAssigneeState), (task.signing_mode as 'orden' | 'paralelo' | null) ?? null).filter((a) => a.id === created.id_task_assignee);
    await notifyTurn({ tx, request, def, notifications, actor, subjectLabel: request.subject }, task.id_task, stepDef, inTurn, 'paralelo');
    return { idAssignee: created.id_task_assignee };
  }, TX_OPTS);
  await send(notifier, notifications);
  return result;
}

/** Sprint 12: sustituciones de la solicitud (para el expediente). */
export async function listSubstitutions(db: SgcDb | Tx, idRequest: number) {
  const rows = await db.sgcSignerSubstitution.findMany({ where: { id_request: idRequest }, orderBy: { id_signer_substitution: 'asc' } });
  return rows.map((r) => ({
    id: r.id_signer_substitution,
    stepKey: r.step_key,
    original: r.original_email,
    substitute: r.substitute_email,
    reason: r.reason,
    absenceFrom: r.absence_from?.toISOString().slice(0, 10) ?? null,
    absenceTo: r.absence_to?.toISOString().slice(0, 10) ?? null,
    assignedBy: r.assigned_by,
    assignedAt: r.assigned_at.toISOString(),
  }));
}

// ---------------------------------------------------------------------------
// Cancelar la solicitud (acción, no paso)
// ---------------------------------------------------------------------------

/**
 * true si el paso actual es posterior a la aprobación (preparación del material,
 * divulgación o capacitación): la versión ya está aprobada aunque la solicitud siga abierta.
 */
export async function isPostApprovalStep(db: SgcDb, idFlowVersion: number, currentTaskKey: string | null): Promise<boolean> {
  if (!currentTaskKey) return false;
  const def = await loadDefinition(db, idFlowVersion);
  const t = def.tasks.find((x) => x.key === currentTaskKey);
  return Boolean(t && (t.assignment === 'alcance' || t.role === 'capacitacion' || t.role === 'material'));
}

export async function cancelRequest(db: SgcDb, notifier: SgcNotifier, access: SgcCompanyAccess | null, idRequest: number, input: { reason: unknown }, actor: SgcActor) {
  const me = lower(actor.email);
  const reason = text(input.reason, 'El motivo de la cancelación', 1000, 5);
  const notifications: SgcNotification[] = [];
  const result = await db.$transaction(async (tx) => {
    const request = await lockRequest(tx, idRequest);
    if (request.status !== 'abierta' && request.status !== 'en_espera') throw new SgcError('La solicitud ya está cerrada.', 409);
    const allowed = me === lower(request.requester_email) || me === lower(request.elaborator_email) || Boolean(access?.canQuality);
    if (!allowed) throw new SgcError('Solo el solicitante, el elaborador o Aseguramiento de Calidad cancelan la solicitud.', 403);
    const def = await loadDefinition(tx, request.id_flow_version);
    if (!def.transitions.some((t) => t.from === request.current_task_key && t.action === 'cancelar')) {
      throw new SgcError('En esta etapa la solicitud ya no se cancela (el documento se anula desde su ficha).', 409);
    }
    // Sprint 4: en la divulgación y la capacitación (versión ya aprobada) solo Calidad cancela.
    const currentDef = def.tasks.find((t) => t.key === request.current_task_key);
    const postApproval = Boolean(currentDef && (currentDef.assignment === 'alcance' || currentDef.role === 'capacitacion' || currentDef.role === 'material'));
    if (postApproval && !access?.canQuality) throw new SgcError('En la divulgación y la capacitación solo Aseguramiento de Calidad cancela la solicitud.', 403);
    const now = new Date();
    const open = await tx.sgcTask.findMany({ where: { id_request: idRequest, status: { in: ['abierta', 'sin_empezar', 'en_espera'] } }, include: { assignees: true } });
    const pendingIds = open.flatMap((t) => t.assignees.filter((a) => a.status === 'pendiente').map((a) => a.id_task_assignee));
    if (open.length) await tx.sgcTask.updateMany({ where: { id_task: { in: open.map((t) => t.id_task) } }, data: { status: 'cancelada', ended_at: now, resolved_by: me, resolution: reason } });
    if (pendingIds.length) {
      await tx.sgcTaskAssignee.updateMany({ where: { id_task_assignee: { in: pendingIds } }, data: { status: 'anulado' } });
      await tx.sgcAuthorization.updateMany({ where: { id_task_assignee: { in: pendingIds }, status: 'pendiente' }, data: { status: 'anulada' } });
    }
    // Lecturas pendientes: quedan excluidas por la cancelación (no se borran).
    await tx.sgcReadRecord.updateMany({ where: { id_request: idRequest, status: 'pendiente' }, data: { status: 'excluido', excluded_by: me, excluded_at: now, exclude_reason: `Solicitud cancelada: ${reason}`.slice(0, 1000) } });
    // La versión aprobada que no llegó a vigente se ANULA; la vigente anterior no cambia.
    const annulled = postApproval ? await annulUnpublishedVersion(tx, request, reason, actor, now) : null;
    await tx.sgcRequest.update({ where: { id_request: idRequest }, data: { status: 'cancelada', cancel_reason: reason, closed_by: me, closed_at: now, current_task_key: null } });
    await addInteraction(tx, idRequest, 'cancelacion', me, `Canceló la solicitud.\nMotivo: ${reason}${annulled ? `\nLa versión aprobada de ${annulled.code} quedó ANULADA (no llegó a vigente); la versión vigente anterior no cambia.` : ''}`);
    const involved = await tx.sgcRequestSigner.findMany({ where: { id_request: idRequest, is_active: true }, select: { user_email: true } });
    notifications.push({
      emails: recipients([request.requester_email, request.elaborator_email, ...involved.map((s) => s.user_email)], me),
      payload: { title: SGC_NOTIFICATION_TITLES.cancelada, body: `#${idRequest} — ${request.subject}`, url: requestUrl(idRequest), tag: `sgc-request-${idRequest}` },
    });
    await writeSgcAudit(tx, { idCompany: request.id_company, actorEmail: me, action: SGC_AUDIT_ACTIONS.solicitudCancelada, entity: 'request', entityId: idRequest, before: { status: request.status }, after: { status: 'cancelada' }, detail: reason, ip: actor.ip, userAgent: actor.userAgent });
    return { status: 'cancelada' };
  }, TX_OPTS);
  await send(notifier, notifications);
  return result;
}

// ---------------------------------------------------------------------------
// Divulgación (Sprint 4): excluir un lector y cerrar la divulgación
// ---------------------------------------------------------------------------

async function openDisseminationTask(tx: Tx, request: RequestRow) {
  const task = await tx.sgcTask.findFirst({ where: { id_request: request.id_request, status: 'abierta', taskDef: { assignment: 'alcance' } }, include: { assignees: true, taskDef: true } });
  if (request.status !== 'abierta' || !task) throw new SgcError('La solicitud no está en divulgación.', 409);
  return task;
}

/**
 * Excluye la lectura de una persona (Calidad, con justificación): p. ej. se
 * retiró de la empresa o está incapacitada. Su cupo se anula (no se borra).
 * Si con eso ya leyeron todos los demás, la divulgación se cierra sola.
 */
export async function excludeReader(db: SgcDb, notifier: SgcNotifier, access: SgcCompanyAccess, idRequest: number, idReadRecord: number, input: { reason: unknown }, actor: SgcActor) {
  if (!access.canQuality) throw new SgcError('Solo Aseguramiento de Calidad excluye una lectura.', 403);
  const reason = text(input.reason, 'La justificación', 1000, 10);
  const me = lower(actor.email);
  const notifications: SgcNotification[] = [];
  const result = await db.$transaction(async (tx) => {
    const request = await lockRequest(tx, idRequest);
    if (request.id_company !== access.idCompany) throw new SgcError('Solicitud no encontrada.', 404);
    const task = await openDisseminationTask(tx, request);
    const rec = await tx.sgcReadRecord.findUnique({ where: { id_read_record: idReadRecord } });
    if (!rec || rec.id_task !== task.id_task) throw new SgcError('Lectura no encontrada.', 404);
    if (rec.status !== 'pendiente') throw new SgcError('Solo se excluye una lectura pendiente.', 409);
    const now = new Date();
    await tx.sgcTaskAssignee.update({ where: { id_task_assignee: rec.id_task_assignee }, data: { status: 'anulado', decided_by: me, decided_at: now, comment: `Excluida: ${reason}` } });
    await tx.sgcReadRecord.update({ where: { id_read_record: rec.id_read_record }, data: { status: 'excluido', excluded_by: me, excluded_at: now, exclude_reason: reason } });
    await addInteraction(tx, idRequest, 'estado', me, `Excluyó la lectura de ${rec.user_email}.\nJustificación: ${reason}`, { idTask: task.id_task, meta: { idReadRecord, email: rec.user_email } });
    await writeSgcAudit(tx, { idCompany: request.id_company, actorEmail: me, action: SGC_AUDIT_ACTIONS.lecturaExcluida, entity: 'read_record', entityId: idReadRecord, before: { status: 'pendiente' }, after: { status: 'excluido' }, detail: reason, ip: actor.ip, userAgent: actor.userAgent });
    const states = task.assignees.map((a) => (a.id_task_assignee === rec.id_task_assignee ? { ...toAssigneeState(a), status: 'anulado' as SgcAssigneeStatus } : toAssigneeState(a)));
    let next: string = task.task_key;
    {
      // 2026-10-03: excluir también cambia el porcentaje de lectura (umbral de aviso); D9: también si con eso se completa.
      const def = await loadDefinition(tx, request.id_flow_version);
      await checkReadThreshold(tx, request, task.id_task, def.tasks.find((t) => t.key === task.task_key)?.poolAuthorizationTypeCode ?? null, notifications, actor);
    }
    if (taskOutcome(states) === 'resuelta') {
      const def = await loadDefinition(tx, request.id_flow_version);
      await tx.sgcTask.update({ where: { id_task: task.id_task }, data: { status: 'resuelta', ended_at: now, resolved_by: me, resolution: 'Divulgación completa: las personas del alcance leyeron y firmaron (con exclusiones justificadas).' } });
      ({ next } = await advanceAfterResolved({ tx, request, def, notifications, actor, subjectLabel: request.subject }, task.task_key, now, me));
    }
    return { excluded: rec.user_email, next };
  }, TX_OPTS);
  await send(notifier, notifications);
  return result;
}

/**
 * Cierra la divulgación por DECISIÓN DE CALIDAD con justificación (plan:
 * «cierra al completar el alcance o por decisión de Calidad»): las lecturas
 * pendientes quedan excluidas con esa justificación y el flujo sigue.
 */
export async function closeDissemination(db: SgcDb, notifier: SgcNotifier, access: SgcCompanyAccess, idRequest: number, input: { reason: unknown }, actor: SgcActor) {
  if (!access.canQuality) throw new SgcError('Solo Aseguramiento de Calidad cierra la divulgación.', 403);
  const reason = text(input.reason, 'La justificación del cierre', 1000, 10);
  const me = lower(actor.email);
  const notifications: SgcNotification[] = [];
  const result = await db.$transaction(async (tx) => {
    const request = await lockRequest(tx, idRequest);
    if (request.id_company !== access.idCompany) throw new SgcError('Solicitud no encontrada.', 404);
    const task = await openDisseminationTask(tx, request);
    if (!request.id_document_version || request.controlled_pdf_status !== 'generado') throw new SgcError('El PDF controlado aún no está generado: no se cierra la divulgación.', 409);
    const now = new Date();
    const pending = await tx.sgcReadRecord.findMany({ where: { id_task: task.id_task, status: 'pendiente' } });
    const read = await tx.sgcReadRecord.count({ where: { id_task: task.id_task, status: 'leido' } });
    if (pending.length) {
      await tx.sgcTaskAssignee.updateMany({ where: { id_task_assignee: { in: pending.map((p) => p.id_task_assignee) }, status: 'pendiente' }, data: { status: 'anulado', decided_by: me, decided_at: now, comment: `Cierre de la divulgación por Calidad: ${reason}`.slice(0, 2000) } });
      await tx.sgcReadRecord.updateMany({ where: { id_read_record: { in: pending.map((p) => p.id_read_record) } }, data: { status: 'excluido', excluded_by: me, excluded_at: now, exclude_reason: `Cierre de la divulgación por Calidad: ${reason}`.slice(0, 1000) } });
    }
    const resolution = `Divulgación cerrada por Aseguramiento de Calidad: ${read} lectura(s) firmada(s), ${pending.length} pendiente(s) excluida(s).\nJustificación: ${reason}`;
    await tx.sgcTask.update({ where: { id_task: task.id_task }, data: { status: 'resuelta', ended_at: now, resolved_by: me, resolution: resolution.slice(0, 2000) } });
    await addInteraction(tx, idRequest, 'estado', me, resolution, { idTask: task.id_task, meta: { read, excluded: pending.map((p) => p.user_email) } });
    await writeSgcAudit(tx, { idCompany: request.id_company, actorEmail: me, action: SGC_AUDIT_ACTIONS.divulgacionCerrada, entity: 'task', entityId: task.id_task, before: { status: 'abierta', pending: pending.length, read }, after: { status: 'resuelta', excluded: pending.map((p) => p.user_email) }, detail: reason, ip: actor.ip, userAgent: actor.userAgent });
    const def = await loadDefinition(tx, request.id_flow_version);
    const { next } = await advanceAfterResolved({ tx, request, def, notifications, actor, subjectLabel: request.subject }, task.task_key, now, me);
    return { read, excluded: pending.length, next };
  }, TX_OPTS);
  await send(notifier, notifications);
  return result;
}

// ---------------------------------------------------------------------------
// Vista de la solicitud / tarea (copia de view-request / view-activities)
// ---------------------------------------------------------------------------

export interface SgcViewer {
  email: string;
  access: readonly SgcCompanyAccess[];
}

const detailInclude = {
  companyConfig: { include: { company: { select: { company: true } } } },
  process: true,
  version: true,
  document: { include: { versions: { select: { id_document_version: true, version_number: true } } } },
  processMap: true,
  documentType: true,
  // Sprint 8: documento padre del que hereda el número.
  parentDocument: { select: { id_document: true, code: true, title: true } },
  tasks: { include: { assignees: { orderBy: { sign_order: 'asc' } }, taskDef: true }, orderBy: [{ id_task: 'asc' }] },
  signers: { orderBy: [{ step_key: 'asc' }, { sign_order: 'asc' }] },
  formValues: { include: { field: true } },
  interactions: { orderBy: { id_interaction: 'asc' } },
  attachments: { orderBy: { id_attachment: 'asc' } },
  // Sprint 3: firmas, listas de chequeo de Calidad y revisiones del borrador (sin el HTML).
  signatures: { orderBy: { id_signature: 'asc' } },
  qualityChecks: { orderBy: { id_quality_check: 'asc' } },
  draftRevisions: { orderBy: { revision_number: 'asc' }, select: { id_draft_revision: true, revision_number: true, origin: true, sha256: true, size_bytes: true, note: true, saved_by: true, saved_at: true } },
} satisfies Prisma.SgcRequestInclude;

type DetailRow = Prisma.SgcRequestGetPayload<{ include: typeof detailInclude }>;

export interface SgcRequestPermissions {
  canNote: boolean;
  canUploadDraft: boolean;
  canUploadSupport: boolean;
  canChangeSigners: boolean;
  /** 2026-10-05: lo que guarde esta persona queda SUGERIDO (no definitivo). */
  signersSuggestOnly: boolean;
  /** 2026-10-05: puede confirmar con un clic lo sugerido (si lo hay). */
  canConfirmSuggestion: boolean;
  canCancel: boolean;
  canEditForm: boolean;
  isRequester: boolean;
  isElaborator: boolean;
  isQuality: boolean;
  /** Sprint 12: integrante del grupo exclusivo SGC-SUSTITUTOS (asigna firmantes sustitutos). */
  canSubstitute: boolean;
}

/**
 * Cómo participa la persona: «full» (solicitante, elaborador, firmante,
 * responsable o integrante del grupo con un cupo pendiente), «reader» (SOLO
 * como lectora de la divulgación, Sprint 4) o null (no participa).
 */
function involvementKind(row: DetailRow, email: string, pools: readonly string[]): 'full' | 'reader' | null {
  const me = lower(email);
  const emails = new Set<string>([lower(row.requester_email), lower(row.elaborator_email)]);
  let reader = false;
  for (const s of row.signers) if (s.is_active) emails.add(lower(s.user_email));
  for (const t of row.tasks) {
    const isReading = t.taskDef.assignment === 'alcance';
    for (const a of t.assignees) {
      if (isReading) {
        if (a.user_email && lower(a.user_email) === me) reader = true;
        if (a.decided_by && lower(a.decided_by) !== lower(a.user_email)) emails.add(lower(a.decided_by));
        continue;
      }
      if (a.user_email) emails.add(lower(a.user_email));
      if (a.decided_by) emails.add(lower(a.decided_by));
    }
  }
  const poolPending = row.tasks.some((t) => t.status === 'abierta' && t.assignees.some((a) => !a.user_email && a.status === 'pendiente' && a.pool_type_code && pools.includes(a.pool_type_code)));
  // Sprint 12: el grupo SGC-SUSTITUTOS ve las solicitudes para resolver una ausencia.
  if (emails.has(me) || poolPending || pools.includes(SGC_AUTH_TYPE_SUBSTITUTES)) return 'full';
  return reader ? 'reader' : null;
}

/** Detalle completo si la persona puede verlo (involucrada o Calidad); si no, 404 (no se revela). */
export async function getRequestDetail(db: SgcDb, idRequest: number, viewer: SgcViewer, focusTaskId?: number | null) {
  const row = await db.sgcRequest.findUnique({ where: { id_request: idRequest }, include: detailInclude });
  if (!row) throw new SgcError('Solicitud no encontrada.', 404);
  const access = viewer.access.find((a) => a.idCompany === row.id_company && a.canRead);
  if (!access) throw new SgcError('Solicitud no encontrada.', 404);
  const me = lower(viewer.email);
  const pools = await getPoolTypeCodes(db, row.id_company, me);
  const isQuality = access.canQuality;
  const kind = isQuality ? 'full' : involvementKind(row, me, pools);
  if (!kind) throw new SgcError('Solicitud no encontrada.', 404);
  // Sprint 4: quien solo es LECTOR de la divulgación ve su lectura, no el expediente de elaboración.
  const readerOnly = kind === 'reader';
  const def = await loadDefinition(db, row.id_flow_version);
  const defByKey = new Map(def.tasks.map((t) => [t.key, t]));

  const allEmails = new Set<string>([row.requester_email, row.elaborator_email]);
  row.signers.forEach((s) => allEmails.add(s.user_email));
  row.tasks.forEach((t) => t.assignees.forEach((a) => { if (a.user_email) allEmails.add(a.user_email); if (a.decided_by) allEmails.add(a.decided_by); }));
  row.interactions.forEach((i) => allEmails.add(i.author_email));
  row.attachments.forEach((a) => allEmails.add(a.uploaded_by));
  row.draftRevisions.forEach((r) => allEmails.add(r.saved_by));
  const names = await namesFor(db, allEmails);
  const nameOf = (e: string | null) => (e ? names.get(lower(e)) ?? e : null);

  const isOpen = row.status === 'abierta';
  const isRequester = me === lower(row.requester_email);
  const isElaborator = me === lower(row.elaborator_email);
  const currentTask = row.tasks.filter((t) => t.status === 'abierta' || t.status === 'en_espera').at(-1) ?? null;
  const inElaboration = Boolean(currentTask && currentTask.status === 'abierta' && defByKey.get(currentTask.task_key)?.assignment === 'elaborador');
  const cancellable = def.transitions.some((t) => t.from === row.current_task_key && t.action === 'cancelar');
  const currentDef = row.current_task_key ? defByKey.get(row.current_task_key) : undefined;
  const postApproval = Boolean(currentDef && (currentDef.assignment === 'alcance' || currentDef.role === 'capacitacion'));
  // 2026-10-05: firmantes y alcance los selecciona quien ejecuta la primera tarea y/o Calidad, nunca el solicitante.
  const assigner: SgcAssignerInput = { email: me, isQuality, poolTypeCodes: pools, requesterEmail: row.requester_email, elaboratorEmail: row.elaborator_email, firstTaskPeople: firstTaskPeopleOf(def, row.tasks) };
  const canAssign = canAssignParticipants(def, assigner, sgcAssignmentPolicy());
  // Quien no selecciona pero es el solicitante (o el elaborador) SUGIERE con la misma pantalla.
  const canSuggest = !canAssign && canSuggestParticipants(assigner);
  const trainingPending = row.requires_training === null && typeof row.requires_training_suggested === 'boolean';
  const hasPending = trainingPending || row.signers.some(isPendingSuggestion) || (await db.sgcDisseminationScope.count({ where: { id_request: row.id_request, ...SGC_PENDING_SUGGESTION } })) > 0;
  const permissions: SgcRequestPermissions = {
    canNote: !readerOnly && (row.status === 'abierta' || row.status === 'en_espera'),
    canUploadDraft: isOpen && isElaborator && inElaboration,
    canUploadSupport: isOpen && !readerOnly,
    canChangeSigners: isOpen && (canAssign || canSuggest) && !postApproval,
    signersSuggestOnly: canSuggest,
    canConfirmSuggestion: isOpen && canAssign && !postApproval && hasPending,
    canCancel: (row.status === 'abierta' || row.status === 'en_espera') && cancellable && (postApproval ? isQuality : isRequester || isElaborator || isQuality),
    canEditForm: isOpen && (isRequester || isElaborator) && !postApproval,
    isRequester,
    isElaborator,
    isQuality,
    canSubstitute: isOpen && pools.includes(SGC_AUTH_TYPE_SUBSTITUTES),
  };

  // S15: el contexto de segregación se usa también para mostrar (o no) la acción del elaborador en revisión (D14).
  const segCtx = readerOnly ? null : await segregationOf(db, row);
  const v7 = requesterElaborates(def);
  const sigById = new Map(row.signatures.map((sg) => [sg.id_signature, sg]));
  const signatureOf = (id: number | null) => {
    const sg = id ? sigById.get(id) : null;
    return sg ? { uid: sg.signature_uid.trim(), signedAt: sg.signed_at.toISOString(), reason: sg.reason, recordHash: sg.record_hash.trim(), contentSha256: sg.content_sha256.trim() } : null;
  };
  const tasks = row.tasks.map((t) => {
    const tDef = defByKey.get(t.task_key);
    const states = t.assignees.map(toAssigneeState);
    const turn = new Set(t.status === 'abierta' ? assigneesInTurn(states, (t.signing_mode as 'orden' | 'paralelo' | null) ?? null).map((a) => a.id) : []);
    const mine = t.assignees.filter((a) => a.status === 'pendiente' && ((a.user_email && lower(a.user_email) === me) || (!a.user_email && a.pool_type_code && pools.includes(a.pool_type_code))));
    const myTurn = mine.find((a) => turn.has(a.id_task_assignee)) ?? null;
    // El elaborador no decide revisión ni aprobación de lo suyo (salvo la revisión de Calidad habilitada, D14); sí sus pasos («creador»).
    const selfReviewOk = Boolean(tDef && segCtx && signerStepKind(tDef) === 'revision' && elaboratorMayReview('revision', segCtx));
    const ownCreationAuth = Boolean(myTurn && tDef?.isAuthorization && tDef.assignment === 'calidad' && creationAuthorizationDenial(me, row.requester_email));
    const ownPoolAfterSlot = Boolean(myTurn && !myTurn.user_email && tDef && tDef.assignment !== 'firmantes' && t.assignees.some((a) => a.user_email && a.status === 'aprobado' && lower(a.decided_by ?? a.user_email) === me));
    const blockedBySoD =
      ownCreationAuth ||
      ownPoolAfterSlot ||
      Boolean(myTurn && tDef && tDef.assignment !== 'elaborador' && tDef.assignment !== 'creador' && tDef.assignment !== 'solicitante' && tDef.assignment !== 'alcance' && isElaborator && !selfReviewOk);
    const myPoolSlot = Boolean(myTurn && !myTurn.user_email && myTurn.pool_type_code);
    const checklist = myPoolSlot ? checklistFieldsFor(def.formFields, t.task_key).map((f) => ({ key: f.key, label: f.label, required: f.required, helpText: f.helpText })) : [];
    const single = !t.taskDef.multi_assignee && t.taskDef.assignment !== 'calidad';
    const currentAssignee = t.assignees.find((a) => a.status === 'pendiente');
    return {
      id: t.id_task,
      key: t.task_key,
      name: t.name,
      stepOrder: t.step_order,
      round: t.round,
      status: t.status as SgcTaskStatus,
      statusLabel: SGC_TASK_STATUS_LABELS[t.status as SgcTaskStatus] ?? t.status,
      signingMode: t.signing_mode,
      isSequential: t.signing_mode === 'orden',
      multiAssignee: t.taskDef.multi_assignee,
      isAuthorization: t.taskDef.is_authorization,
      isEnabled: t.taskDef.is_enabled,
      signatureMeaning: t.taskDef.signature_meaning,
      signatureLabel: t.taskDef.signature_meaning ? SGC_SIGNATURE_LABELS[t.taskDef.signature_meaning as keyof typeof SGC_SIGNATURE_LABELS] : null,
      startedAt: t.started_at?.toISOString() ?? null,
      endedAt: t.ended_at?.toISOString() ?? null,
      resolution: t.resolution,
      resolvedBy: nameOf(t.resolved_by),
      assignees: t.assignees.map((a) => ({
        id: a.id_task_assignee,
        email: a.user_email,
        name: a.user_email ? nameOf(a.user_email) : null,
        poolTypeCode: a.pool_type_code,
        signOrder: a.sign_order,
        status: a.status,
        statusLabel: SGC_ASSIGNEE_STATUS_LABELS[a.status as SgcAssigneeStatus] ?? a.status,
        inTurn: turn.has(a.id_task_assignee),
        decidedBy: nameOf(a.decided_by),
        decidedAt: a.decided_at?.toISOString() ?? null,
        comment: a.comment,
        signatureStatus: a.signature_status,
        signatureStatusLabel: SGC_SIGNATURE_STATUS_LABELS[a.signature_status as SgcSignatureStatus] ?? a.signature_status,
        signatureMeaning: a.signature_meaning,
        signature: signatureOf(a.id_signature),
        // Sprint 12: cupo de un SUSTITUTO «en sustitución de» el titular.
        onBehalfOf: a.on_behalf_of,
        onBehalfOfName: a.on_behalf_of ? nameOf(a.on_behalf_of) : null,
      })),
      myAction:
        myTurn && !blockedBySoD
          ? {
              idAssignee: myTurn.id_task_assignee,
              kind: tDef?.assignment === 'elaborador' ? ('enviar' as const) : tDef?.assignment === 'alcance' ? ('leer' as const) : ('decidir' as const),
              // Sprint 3: aprobar/enviar exige firma electrónica con este significado.
              signatureMeaning: myTurn.signature_meaning,
              checklist,
              // S14 (R20): el cupo de verificación de Calidad es una lista de chequeo; no se estampa en el documento.
              qualityVerification: isQualityVerificationSlot(myTurn),
            }
          : null,
      myWaiting: !myTurn && mine.length > 0,
      assignment: tDef?.assignment ?? t.taskDef.assignment,
      role: tDef?.role ?? t.taskDef.role,
      canReturn: def.transitions.some((x) => x.from === t.task_key && x.action === 'devolver'),
      // S15 (R15): la autorización de la creación se puede RECHAZAR (cierra la solicitud).
      canReject: def.transitions.some((x) => x.from === t.task_key && x.action === 'rechazar'),
      blockedReason: ownCreationAuth ? 'Usted hizo esta solicitud: su creación la autoriza otra persona de Aseguramiento de Calidad.' : ownPoolAfterSlot ? 'Usted ya decidió en esta tarea: el cierre del grupo lo hace otra persona.' : null,
      canReassign:
        t.taskDef.assignment !== 'alcance' &&
        t.status === 'abierta' &&
        single &&
        isOpen &&
        Boolean(currentAssignee) &&
        (tDef?.assignment === 'elaborador'
          ? v7
            ? isQuality
            : (isQuality && !isRequester) || lower(currentAssignee?.user_email) === me
          : isRequester || isQuality || lower(currentAssignee?.user_email) === me),
      assignedLabel:
        t.taskDef.assignment === 'alcance'
          ? `Personas del alcance de divulgación (${t.assignees.filter((a) => a.status !== 'reemplazado' && a.status !== 'anulado').length})`
          : t.assignees
              .filter((a) => a.status !== 'reemplazado' && a.status !== 'anulado')
              .map((a) => (a.user_email ? `${nameOf(a.user_email)}${a.on_behalf_of ? ` (en sustitución de ${nameOf(a.on_behalf_of)})` : ''}` : `Grupo ${a.pool_type_code}`))
              .join(', '),
    };
  });

  const steps = def.tasks
    .filter((t) => t.assignment === 'firmantes')
    .map((t) => ({
      key: t.key,
      name: t.name,
      mode: signingModeFor(t, parseSigningModes(row.signing_modes_json)),
      pool: t.poolAuthorizationTypeCode,
      signers: row.signers
        .filter((s) => s.step_key === t.key && s.is_active)
        .map((s) => ({ email: s.user_email, name: nameOf(s.user_email), order: s.sign_order, addedBy: nameOf(s.added_by), addedAt: s.added_at.toISOString() })),
      // 2026-10-05: lo SUGERIDO por el solicitante, pendiente de confirmar (no entra a las tareas).
      suggested: row.signers
        .filter((s) => s.step_key === t.key && isPendingSuggestion(s))
        .map((s) => ({ email: s.user_email, name: nameOf(s.user_email), order: s.sign_order, addedBy: nameOf(s.added_by), addedAt: s.added_at.toISOString() })),
      history: row.signers
        .filter((s) => s.step_key === t.key)
        .map((s) => ({ email: s.user_email, order: s.sign_order, isActive: s.is_active, addedBy: s.added_by, addedAt: s.added_at.toISOString(), removedBy: s.removed_by, removedAt: s.removed_at?.toISOString() ?? null, reason: s.change_reason })),
    }));

  const valueOf = new Map(row.formValues.map((v) => [v.id_flow_form_field, v]));
  const fieldRows = await db.sgcFlowFormField.findMany({ where: { id_flow_version: row.id_flow_version }, orderBy: [{ sort_order: 'asc' }] });
  const formFields = fieldRows.filter((f) => !f.quality_check).map((f) => {
    const d = def.formFields.find((x) => x.key === f.field_key && x.taskKey === f.task_key)!;
    const v = valueOf.get(f.id_flow_form_field);
    return { id: f.id_flow_form_field, key: f.field_key, taskKey: f.task_key, label: f.label, type: f.field_type, required: f.required, options: d?.options ?? [], helpText: f.help_text, value: v?.value_text ?? null, updatedBy: v ? nameOf(v.updated_by) : null };
  });

  const status = row.status as SgcRequestStatus;
  // Sprint 4: divulgación (alcance, lectores, cobertura), lectura propia y capacitación.
  const hasDissemination = def.tasks.some((t) => t.assignment === 'alcance' && t.isEnabled);
  const focusRow = focusTaskId ? row.tasks.find((t) => t.id_task === focusTaskId) : null;
  const reading = focusRow && focusRow.taskDef.assignment === 'alcance' ? await getMyReading(db, focusRow.id_task, me) : null;
  const dissemination = hasDissemination && !readerOnly ? await getDisseminationView(db, row, { email: me, isQuality, canAssign, canSuggest }, nameOf) : null;
  const training = !readerOnly ? await getTrainingView(db, row, { isQuality, email: me }, nameOf) : null;
  // S15 (DOC v7, R17): revisores y aprobadores que se ofrecen (departamento de quien elabora; revisor también de Calidad).
  const signerScope = !readerOnly && permissions.canChangeSigners ? await signerScopeFor(db, row, def) : null;
  const detail = {
    readerOnly,
    reading,
    dissemination,
    training,
    request: {
      id: row.id_request,
      idCompany: row.id_company,
      company: row.companyConfig.company.company,
      subject: row.subject,
      description: row.description,
      requestType: row.request_type,
      requestTypeLabel: sgcRequestTypeLabel(row.request_type),
      status,
      statusLabel: SGC_REQUEST_STATUS_LABELS[status] ?? row.status,
      requesterEmail: row.requester_email,
      requester: nameOf(row.requester_email),
      elaboratorEmail: row.elaborator_email,
      elaborator: nameOf(row.elaborator_email),
      createdAt: row.created_at.toISOString(),
      closedAt: row.closed_at?.toISOString() ?? null,
      closedBy: nameOf(row.closed_by),
      cancelReason: row.cancel_reason,
      currentTaskKey: row.current_task_key,
      flow: { code: row.process.code, name: row.process.name, version: row.version.version_number },
      // S15: modelo de roles de la versión con que nació la solicitud.
      roleModel: v7 ? ('solicitante_elabora' as const) : ('calidad_asigna' as const),
      document: row.document ? { id: row.document.id_document, code: row.document.code, title: row.document.title, status: row.document.status } : null,
      process: row.processMap ? { id: row.processMap.id_process_map, code: row.processMap.code, name: row.processMap.name } : null,
      documentType: row.documentType ? { id: row.documentType.id_document_type, code: row.documentType.code, name: row.documentType.name } : null,
      // Sprint 8: documento padre (hereda su número) y formatos admitidos para el borrador.
      parentDocument: row.parentDocument ? { id: row.parentDocument.id_document, code: row.parentDocument.code, title: row.parentDocument.title } : null,
      // Sprint 10: capacitación de la solicitud (sugerida, confirmada o según el tipo documental).
      trainingFlag: (() => {
        const state = { confirmed: row.requires_training, suggested: row.requires_training_suggested, typeDefault: row.documentType?.requires_training ?? true };
        const source = trainingFlagSource(state);
        const locked = row.tasks.some((t) => SGC_TRAINING_LOCKED_ROLES.includes(t.taskDef.role));
        return {
          effective: effectiveRequiresTraining(state),
          source,
          sourceLabel: SGC_TRAINING_FLAG_SOURCE_LABELS[source],
          suggested: row.requires_training_suggested,
          confirmed: row.requires_training,
          typeDefault: row.documentType?.requires_training ?? true,
          confirmedBy: nameOf(row.training_confirmed_by),
          confirmedAt: row.training_confirmed_at?.toISOString() ?? null,
          canChange: isOpen && canAssign && !locked,
        };
      })(),
      // S16 (R32): los formatos del tipo documental (Word por defecto; Excel si Calidad lo habilitó) y PDF solo sin encabezado obligatorio.
      draftFormats: draftFormatsFor(row.documentType?.draft_extensions ?? null, row.companyConfig.header_mandatory),
    },
    focusTaskId: focusTaskId ?? null,
    tasks,
    steps,

    formFields,
    interactions: row.interactions.map((i) => ({ id: i.id_interaction.toString(), kind: i.kind, authorEmail: i.author_email, author: nameOf(i.author_email), body: i.body, createdAt: i.created_at.toISOString(), idTask: i.id_task })),
    attachments: row.attachments.map((a) => ({
      id: a.id_attachment,
      fileName: a.file_name,
      purpose: a.purpose,
      sizeBytes: a.size_bytes,
      sha256: a.sha256,
      uploadedBy: nameOf(a.uploaded_by),
      uploadedByEmail: a.uploaded_by,
      createdAt: a.created_at.toISOString(),
      withdrawnAt: a.withdrawn_at?.toISOString() ?? null,
      withdrawReason: a.withdraw_reason,
    })),
    permissions,
    // Excepción de Calidad (2026-10-13): solicitante y/o elaborador que SÍ pueden quedar como revisores.
    segregation: !segCtx ? { reviewExempt: [] as string[], qualitySelfReview: false } : { reviewExempt: reviewExemptions(segCtx), qualitySelfReview: segCtx.qualitySelfReview },
    signerScope,
    // Sprint 12: sustituciones de firmantes (quién, por quién, motivo y periodo).
    substitutions: readerOnly ? [] : await listSubstitutions(db, row.id_request),
    signatureNotice: SGC_SIGNATURE_NOTICE,
    // Sprint 3: borrador vigente (lo que se firma), revisiones del editor, firmas, chequeos y PDF controlado.
    currentDraft: (() => {
      const d = pickCurrentDraft(row.attachments, row.draftRevisions);
      return d ? { kind: d.kind, ref: d.ref, name: d.name, sha256: d.sha256, format: d.format, at: d.at.toISOString() } : null;
    })(),
    draftRevisions: row.draftRevisions.map((r) => ({ id: r.id_draft_revision, number: r.revision_number, origin: r.origin, sha256: r.sha256.trim(), sizeBytes: r.size_bytes, note: r.note, savedBy: nameOf(r.saved_by), savedAt: r.saved_at.toISOString() })),
    signatures: row.signatures.map((sg) => ({
      uid: sg.signature_uid.trim(),
      idTask: sg.id_task,
      meaning: sg.meaning,
      meaningLabel: SGC_SIGNATURE_LABELS[sg.meaning as keyof typeof SGC_SIGNATURE_LABELS] ?? sg.meaning,
      signerEmail: sg.signer_email,
      signerName: sg.signer_name ?? nameOf(sg.signer_email),
      onBehalfOf: sg.on_behalf_of,
      signedAt: sg.signed_at.toISOString(),
      reason: sg.reason,
      contentName: sg.content_name,
      contentSha256: sg.content_sha256.trim(),
      recordHash: sg.record_hash.trim(),
      evidencePath: isQuality ? sg.evidence_path : null,
      ip: isQuality ? sg.ip : null,
    })),
    qualityChecks: row.qualityChecks.map((q) => ({ id: q.id_quality_check, idTask: q.id_task, result: q.result, checkedBy: nameOf(q.checked_by), checkedAt: q.checked_at.toISOString(), items: JSON.parse(q.items_json) as { key: string; label: string; answerLabel: string; observation: string | null }[] })),
    controlledPdf: {
      status: row.controlled_pdf_status,
      error: isQuality ? row.controlled_pdf_error : null,
      idDocumentVersion: row.id_document_version,
      idDocument: row.id_document,
    },
  };
  if (!readerOnly) return detail;
  // LECTOR: solo su tarea de lectura y su propia firma; nada del expediente de elaboración.
  return {
    ...detail,
    tasks: detail.tasks.filter((t) => t.assignment === 'alcance').map((t) => ({ ...t, assignees: t.assignees.filter((a) => lower(a.email) === me) })),
    steps: [],
    formFields: [],
    interactions: [],
    attachments: [],
    currentDraft: null,
    draftRevisions: [],
    signatures: detail.signatures.filter((sg) => lower(sg.signerEmail) === me),
    qualityChecks: [],
  };
}

export type SgcRequestDetail = Awaited<ReturnType<typeof getRequestDetail>>;

// ---------------------------------------------------------------------------
// Bandeja «Tareas documentales» y «Mis solicitudes»
// ---------------------------------------------------------------------------

export interface SgcInboxRow {
  idTask: number;
  idAssignee: number;
  idRequest: number;
  idCompany: number;
  company: string;
  task: string;
  subject: string;
  status: string;
  statusLabel: string;
  createdAt: string;
  requester: string | null;
  assigned: string;
  isPool: boolean;
  isAuthorization: boolean;
  /** Sprint 9: clave y rol del paso (para el tablero «Mis pendientes»). */
  taskKey: string;
  role: string;
}

/**
 * Tareas de la persona (una fila por cupo): «Abierto» si le toca, «Sin
 * Empezar» si espera turno (firma en orden), «Resuelto» si ya decidió y
 * «Cancelado» si su cupo se anuló o reemplazó. Incluye los cupos de GRUPO
 * pendientes de los tipos a los que pertenece.
 */
export async function listTaskInbox(
  db: SgcDb,
  email: string,
  access: readonly SgcCompanyAccess[],
  opts: { status?: string | null; idCompany?: number | null; idRequest?: number | null } = {}
): Promise<SgcInboxRow[]> {
  const me = lower(email);
  const companies = access.filter((a) => a.canRead).map((a) => a.idCompany).filter((c) => !opts.idCompany || c === opts.idCompany);
  if (companies.length === 0) return [];
  const pools = await db.sgcAuthorizationTypeUser.findMany({
    where: { user_email: me, revoked_at: null, type: { id_company: { in: companies }, is_active: true } },
    select: { type: { select: { code: true, id_company: true } } },
  });
  const poolCodes = [...new Set(pools.map((p) => p.type.code))];
  const rows = await db.sgcTaskAssignee.findMany({
    where: {
      task: { request: { id_company: { in: companies }, ...(opts.idRequest ? { id_request: opts.idRequest } : {}) } },
      OR: [{ user_email: me }, ...(poolCodes.length ? [{ user_email: null, pool_type_code: { in: poolCodes }, status: 'pendiente' }] : []), { user_email: null, decided_by: me }],
    },
    // Sprint 6 (rendimiento): para saber a quién le toca bastan los cupos PENDIENTES (una divulgación tiene un cupo por lector).
    include: { task: { include: { assignees: { where: { status: 'pendiente' } }, taskDef: true, request: { include: { companyConfig: { include: { company: { select: { company: true } } } } } } } } },
    orderBy: { id_task_assignee: 'desc' },
    take: 500,
  });
  const names = await namesFor(db, rows.map((r) => r.task.request.requester_email).concat([me]));
  const out: SgcInboxRow[] = [];
  for (const r of rows) {
    const t = r.task;
    const turn = new Set(t.status === 'abierta' ? assigneesInTurn(t.assignees.map(toAssigneeState), (t.signing_mode as 'orden' | 'paralelo' | null) ?? null).map((a) => a.id) : []);
    let status: SgcTaskStatus;
    if (r.status === 'aprobado' || r.status === 'devuelto') status = 'resuelta';
    else if (r.status === 'anulado' || r.status === 'reemplazado') status = 'cancelada';
    else if (t.status === 'abierta') status = turn.has(r.id_task_assignee) ? 'abierta' : 'sin_empezar';
    else status = (t.status as SgcTaskStatus) === 'en_espera' ? 'en_espera' : 'cancelada';
    if (opts.status && opts.status !== 'todas' && opts.status !== status) continue;
    out.push({
      idTask: t.id_task,
      idAssignee: r.id_task_assignee,
      idRequest: t.id_request,
      idCompany: t.request.id_company,
      company: t.request.companyConfig.company.company,
      task: t.round > 1 ? `${t.name} (ronda ${t.round})` : t.name,
      subject: t.request.subject,
      status,
      statusLabel: SGC_TASK_STATUS_LABELS[status],
      createdAt: t.created_at.toISOString(),
      requester: names.get(lower(t.request.requester_email)) ?? t.request.requester_email,
      assigned: r.user_email ? names.get(lower(r.user_email)) ?? r.user_email : `Grupo ${r.pool_type_code}`,
      isPool: !r.user_email,
      isAuthorization: t.taskDef.is_authorization || !r.user_email,
      taskKey: t.task_key,
      role: t.taskDef.role,
    });
  }
  return out;
}

export interface SgcMyRequestRow {
  id: number;
  subject: string;
  requestTypeLabel: string;
  company: string;
  status: string;
  statusLabel: string;
  currentTask: string | null;
  createdAt: string;
  elaborator: string | null;
}

/** Solicitudes que la persona creó o elabora (Calidad: todas las de la empresa). */
export async function listMyRequests(db: SgcDb, email: string, access: readonly SgcCompanyAccess[], opts: { idCompany?: number | null } = {}): Promise<SgcMyRequestRow[]> {
  const me = lower(email);
  const readable = access.filter((a) => a.canRead && (!opts.idCompany || a.idCompany === opts.idCompany));
  if (readable.length === 0) return [];
  const quality = readable.filter((a) => a.canQuality).map((a) => a.idCompany);
  const others = readable.filter((a) => !a.canQuality).map((a) => a.idCompany);
  const rows = await db.sgcRequest.findMany({
    where: {
      OR: [
        ...(quality.length ? [{ id_company: { in: quality } }] : []),
        ...(others.length ? [{ id_company: { in: others }, OR: [{ requester_email: me }, { elaborator_email: me }] }] : []),
      ],
    },
    include: { companyConfig: { include: { company: { select: { company: true } } } }, tasks: { orderBy: { id_task: 'desc' }, take: 1 } },
    orderBy: { id_request: 'desc' },
    take: 500,
  });
  const names = await namesFor(db, rows.map((r) => r.elaborator_email));
  return rows.map((r) => ({
    id: r.id_request,
    subject: r.subject,
    requestTypeLabel: sgcRequestTypeLabel(r.request_type),
    company: r.companyConfig.company.company,
    status: r.status,
    statusLabel: SGC_REQUEST_STATUS_LABELS[r.status as SgcRequestStatus] ?? r.status,
    currentTask: r.status === 'abierta' || r.status === 'en_espera' ? r.tasks[0]?.name ?? null : null,
    createdAt: r.created_at.toISOString(),
    elaborator: names.get(lower(r.elaborator_email)) ?? r.elaborator_email,
  }));
}

// ---------------------------------------------------------------------------
// Historial: notas, adjuntos e información adicional
// ---------------------------------------------------------------------------

export async function assertCanView(db: SgcDb | Tx, idRequest: number, viewer: SgcViewer) {
  const row = await db.sgcRequest.findUnique({ where: { id_request: idRequest }, include: { signers: true, tasks: { include: { assignees: true, taskDef: true } } } });
  if (!row) throw new SgcError('Solicitud no encontrada.', 404);
  const access = viewer.access.find((a) => a.idCompany === row.id_company && a.canRead);
  if (!access) throw new SgcError('Solicitud no encontrada.', 404);
  const pools = await getPoolTypeCodes(db, row.id_company, viewer.email);
  // Sprint 6: quien SOLO es lector de la divulgación no entra al expediente por la API (notas,
  // adjuntos, borradores), igual que la vista ya se lo oculta; su lectura va por /reading.
  if (!access.canQuality && involvementKind(row as unknown as DetailRow, viewer.email, pools) !== 'full') throw new SgcError('Solicitud no encontrada.', 404);
  return { row, access };
}

export async function addNote(db: SgcDb, notifier: SgcNotifier, idRequest: number, input: { body: unknown; notifyEmails?: unknown }, viewer: SgcViewer, actor: SgcActor) {
  const body = text(input.body, 'La nota', 4000);
  const { row } = await assertCanView(db, idRequest, viewer);
  if (row.status !== 'abierta' && row.status !== 'en_espera') throw new SgcError('La solicitud está cerrada: el historial ya no admite notas.', 409);
  const requested = Array.isArray(input.notifyEmails) ? recipients(input.notifyEmails.map(String), actor.email).slice(0, 30) : [];
  // Sprint 6: solo se notifica a personas que pueden actuar en el SGC de la empresa (no a cualquier correo).
  const eligible = requested.length ? new Set((await listEligibleUsers(db, row.id_company)).map((u) => u.email)) : new Set<string>();
  const notify = requested.filter((e) => eligible.has(lower(e)));
  await db.$transaction(async (tx) => {
    await addInteraction(tx, idRequest, 'nota', lower(actor.email), body, { notifyEmails: notify });
    await writeSgcAudit(tx, { idCompany: row.id_company, actorEmail: actor.email, action: SGC_AUDIT_ACTIONS.notaAgregada, entity: 'request', entityId: idRequest, after: { length: body.length, notify }, ip: actor.ip, userAgent: actor.userAgent });
  });
  await send(notifier, [{ emails: notify, payload: { title: SGC_NOTIFICATION_TITLES.nota, body: `#${idRequest} — ${body}`.slice(0, 300), url: requestUrl(idRequest), tag: `sgc-request-${idRequest}-nota` } }]);
  return { ok: true };
}

export async function uploadAttachment(
  db: SgcDb,
  upload: SgcUploader,
  idRequest: number,
  input: { purpose: unknown; fileName: string; contentType: string; bytes: Uint8Array },
  viewer: SgcViewer,
  actor: SgcActor
) {
  const purpose = input.purpose === 'borrador' ? 'borrador' : 'soporte';
  const { row } = await assertCanView(db, idRequest, viewer);
  if (row.status !== 'abierta') throw new SgcError('La solicitud no está abierta.', 409);
  if (!input.bytes.length) throw new SgcError('El archivo está vacío.');
  if (input.bytes.length > MAX_ATTACHMENT_BYTES) throw new SgcError('El archivo supera 25 MB.');
  const fileName = input.fileName.replace(/[\\/:*?"<>|]+/g, '_').trim().slice(0, 200);
  if (!fileName) throw new SgcError('Nombre de archivo inválido.');
  if (purpose === 'borrador') {
    if (lower(row.elaborator_email) !== lower(actor.email)) throw new SgcError('Solo el elaborador carga el borrador del documento.', 403);
    const open = row.tasks.find((t) => t.status === 'abierta' && t.taskDef.assignment === 'elaborador');
    if (!open) throw new SgcError('El borrador se carga durante la elaboración.', 409);
    if (!DRAFT_EXT.test(fileName)) throw new SgcError('El borrador debe ser Word (.docx, .doc), Excel (.xlsx, si el tipo documental lo admite) o PDF.');
    // S16 (R32, D17): formatos admitidos por el TIPO DOCUMENTAL (por defecto solo Word; p. ej. «Formato»: Word y Excel).
    const allowed = parseDraftExtensions((await db.sgcDocumentType.findFirst({ where: { id_document_type: row.id_document_type ?? -1 }, select: { draft_extensions: true } }))?.draft_extensions);
    const isExcel = /\.xlsx$/i.test(fileName);
    if (isExcel) {
      if (!allowed.includes('xlsx')) throw new SgcError('Este tipo documental no admite borradores en Excel: súbalo en Word (.docx). Aseguramiento de Calidad lo habilita en Configuración → Tipos documentales.', 415);
      if (!isXlsxWorkbook(input.bytes)) throw new SgcError('El borrador no es un Excel (.xlsx) válido.');
      await xlsxToSheet(input.bytes).catch(() => {
        throw new SgcError('No se pudo leer el Excel: guárdelo de nuevo como libro de Excel (.xlsx) sin contraseña.', 415);
      });
    } else if (/\.(docx|doc)$/i.test(fileName) && !allowed.includes('docx')) {
      throw new SgcError('Este tipo documental recibe el borrador en Excel (.xlsx).', 415);
    }
    // Sprint 6: el contenido debe ser de verdad un Word o un PDF (firma del archivo, no solo la extensión).
    if (!isExcel && !(isPdf(input.bytes) || isWord(input.bytes, fileName))) throw new SgcError('El borrador no es un Word o PDF válido.');
    // Sprint 8 (Calidad OLP, 2026-10-07; memoria rn-sgc-borrador-solo-word): con el encabezado institucional
    // obligatorio, el borrador de un documento nuevo o de una nueva versión va en Word o en el editor.
    if (isPdf(input.bytes) && (await isHeaderMandatory(db, row.id_company))) {
      throw new SgcError('El borrador va en Word (.docx) o en el editor de la app: un PDF no admite el encabezado institucional ni los campos del sistema. El PDF solo se usa en la carga inicial de documentos vigentes.', 415);
    }
  } else if (BLOCKED_SUPPORT_EXT.test(fileName)) {
    throw new SgcError('Ese tipo de archivo no se admite como soporte (ejecutables, scripts o páginas web).');
  }
  const config = await db.sgcCompanyConfig.findUniqueOrThrow({ where: { id_company: row.id_company } });
  const segments = [...config.storage_root.split('/').filter(Boolean), '_solicitudes', `SOL-${idRequest}`];
  const sha = sha256Hex(input.bytes);
  const stamped = `${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}_${fileName}`;
  const item = await upload(segments, stamped, input.bytes, input.contentType || 'application/octet-stream');
  return db.$transaction(async (tx) => {
    // Solo aviso (no bloquea): ¿ya hay en esta solicitud un adjunto idéntico (mismo SHA-256)?
    const duplicates =
      purpose === 'borrador'
        ? findDuplicateBySha(await tx.sgcAttachment.findMany({ where: { id_request: idRequest, sha256: sha, withdrawn_at: null }, select: { id_attachment: true, file_name: true, sha256: true, withdrawn_at: true } }), sha)
        : [];
    const att = await tx.sgcAttachment.create({
      data: {
        id_request: idRequest,
        purpose,
        file_name: fileName,
        item_id: item.id,
        storage_path: `${segments.join('/')}/${stamped}`,
        content_type: (input.contentType || 'application/octet-stream').slice(0, 150),
        size_bytes: input.bytes.length,
        sha256: sha,
        uploaded_by: lower(actor.email),
      },
    });
    await addInteraction(tx, idRequest, 'adjunto', lower(actor.email), `Adjuntó ${purpose === 'borrador' ? 'el borrador' : 'un soporte'}: ${fileName}.`, { meta: { idAttachment: att.id_attachment, sha256: sha } });
    await writeSgcAudit(tx, { idCompany: row.id_company, actorEmail: actor.email, action: SGC_AUDIT_ACTIONS.adjuntoCargado, entity: 'attachment', entityId: att.id_attachment, after: { idRequest, fileName, purpose, sha256: sha, size: input.bytes.length }, ip: actor.ip, userAgent: actor.userAgent });
    return { id: att.id_attachment, sha256: sha, duplicateOf: duplicates.map((d) => ({ id: d.id_attachment, fileName: d.file_name })) };
  });
}

export async function withdrawAttachment(db: SgcDb, idRequest: number, idAttachment: number, input: { reason: unknown }, viewer: SgcViewer, actor: SgcActor) {
  const reason = text(input.reason, 'El motivo', 1000, 5);
  const { row, access } = await assertCanView(db, idRequest, viewer);
  if (row.status !== 'abierta') throw new SgcError('La solicitud no está abierta.', 409);
  const att = await db.sgcAttachment.findUnique({ where: { id_attachment: idAttachment } });
  if (!att || att.id_request !== idRequest) throw new SgcError('Adjunto no encontrado.', 404);
  if (att.withdrawn_at) throw new SgcError('El adjunto ya estaba retirado.', 409);
  const me = lower(actor.email);
  if (me !== lower(att.uploaded_by) && me !== lower(row.elaborator_email) && !access.canQuality) throw new SgcError('Solo quien lo cargó, el elaborador o Calidad retiran un adjunto.', 403);
  // Sprint 6: el borrador solo se retira durante la elaboración (después ya lo están firmando).
  if (att.purpose === 'borrador' && !row.tasks.some((t) => t.status === 'abierta' && t.taskDef.assignment === 'elaborador')) {
    throw new SgcError('El borrador solo se retira durante la elaboración; para cambiarlo, devuelva el documento a elaboración.', 409);
  }
  return db.$transaction(async (tx) => {
    await tx.sgcAttachment.update({ where: { id_attachment: idAttachment }, data: { withdrawn_at: new Date(), withdrawn_by: me, withdraw_reason: reason } });
    await addInteraction(tx, idRequest, 'adjunto', me, `Retiró el adjunto ${att.file_name} (no se borra: queda en el historial).\nMotivo: ${reason}`, { meta: { idAttachment } });
    await writeSgcAudit(tx, { idCompany: row.id_company, actorEmail: me, action: SGC_AUDIT_ACTIONS.adjuntoRetirado, entity: 'attachment', entityId: idAttachment, before: { withdrawn: false }, after: { withdrawn: true }, detail: reason, ip: actor.ip, userAgent: actor.userAgent });
    return { ok: true };
  });
}

/** Adjunto para descargarlo (lo registra en la auditoría). */
export async function getAttachmentForDownload(db: SgcDb, idRequest: number, idAttachment: number, viewer: SgcViewer, actor: SgcActor) {
  const { row } = await assertCanView(db, idRequest, viewer);
  const att = await db.sgcAttachment.findUnique({ where: { id_attachment: idAttachment } });
  if (!att || att.id_request !== idRequest) throw new SgcError('Adjunto no encontrado.', 404);
  // 2026-10-05 (RN: «Ver documento» nunca descarga): el adjunto solo se VE en el visor de la app; queda como consulta.
  await writeSgcAudit(db, { idCompany: row.id_company, actorEmail: actor.email, action: SGC_AUDIT_ACTIONS.documentoConsulta, entity: 'attachment', entityId: idAttachment, after: { idRequest, fileName: att.file_name }, detail: `Visualización del adjunto en el visor de la app (solicitud #${idRequest}).`, ip: actor.ip, userAgent: actor.userAgent });
  return { itemId: att.item_id, fileName: att.file_name, contentType: att.content_type, sha256: att.sha256, purpose: att.purpose };
}

export async function saveFormValues(db: SgcDb, idRequest: number, input: { values: unknown }, viewer: SgcViewer, actor: SgcActor) {
  const { row } = await assertCanView(db, idRequest, viewer);
  if (row.status !== 'abierta') throw new SgcError('La solicitud no está abierta.', 409);
  const me = lower(actor.email);
  if (me !== lower(row.requester_email) && me !== lower(row.elaborator_email)) throw new SgcError('Solo el solicitante o el elaborador editan la información adicional.', 403);
  const values = input.values && typeof input.values === 'object' ? (input.values as Record<string, unknown>) : {};
  const def = await loadDefinition(db, row.id_flow_version);
  return db.$transaction(async (tx) => {
    const before = await tx.sgcFormValue.findMany({ where: { id_request: idRequest }, include: { field: true } });
    // La lista de chequeo de Calidad no es «información adicional»: la responde Calidad al firmar.
    const saved = await saveFieldValues(tx, idRequest, row.id_flow_version, def.formFields.filter((f) => !f.qualityCheck), values, me, true);
    if (Object.keys(saved).length === 0) return { saved };
    await addInteraction(tx, idRequest, 'estado', me, `Actualizó la información adicional: ${Object.keys(saved).map((k) => def.formFields.find((f) => f.key === k)?.label ?? k).join(', ')}.`);
    await writeSgcAudit(tx, { idCompany: row.id_company, actorEmail: me, action: SGC_AUDIT_ACTIONS.solicitudFormulario, entity: 'request', entityId: idRequest, before: Object.fromEntries(before.map((b) => [b.field.field_key, b.value_text])), after: saved, ip: actor.ip, userAgent: actor.userAgent });
    return { saved };
  });
}

// ---------------------------------------------------------------------------
// Ayudas para las rutas
// ---------------------------------------------------------------------------

/** Empresa de una solicitud (404 si no existe). */
export async function companyOfRequest(db: SgcDb, idRequest: number): Promise<number> {
  const row = await db.sgcRequest.findUnique({ where: { id_request: idRequest }, select: { id_company: true } });
  if (!row) throw new SgcError('Solicitud no encontrada.', 404);
  return row.id_company;
}

/** Solicitud y empresa de una tarea (404 si no existe). */
export async function requestOfTask(db: SgcDb, idTask: number): Promise<{ idRequest: number; idCompany: number }> {
  const row = await db.sgcTask.findUnique({ where: { id_task: idTask }, select: { id_request: true, request: { select: { id_company: true } } } });
  if (!row) throw new SgcError('Tarea no encontrada.', 404);
  return { idRequest: row.id_request, idCompany: row.request.id_company };
}

/** Vista de una tarea documental: la solicitud completa con la tarea enfocada. */
export async function getTaskDetail(db: SgcDb, idTask: number, viewer: SgcViewer) {
  const { idRequest } = await requestOfTask(db, idTask);
  return getRequestDetail(db, idRequest, viewer, idTask);
}

/** Tarea y cupo de una autorización (para decidirla con el mismo motor). */
export async function taskOfAuthorization(db: SgcDb, idAuthorization: number): Promise<{ idTask: number; idAssignee: number; idCompany: number }> {
  const row = await db.sgcAuthorization.findUnique({ where: { id_authorization: idAuthorization }, select: { id_company: true, id_task_assignee: true, assignee: { select: { id_task: true } } } });
  if (!row) throw new SgcError('Autorización no encontrada.', 404);
  return { idTask: row.assignee.id_task, idAssignee: row.id_task_assignee, idCompany: row.id_company };
}

/** Formulario de una solicitud nueva: campos de la versión VIGENTE del flujo. */
export async function getRequestForm(db: SgcDb, idCompany: number, flowCode = SGC_DOCUMENT_FLOW_CODE) {
  const { process, version } = await getCurrentFlowVersion(db, idCompany, flowCode);
  const def = await loadDefinition(db, version.id_flow_version);
  return {
    flow: { code: process.code, name: process.name, version: version.version_number },
    // S15: con el DOC v7 la pantalla avisa que el solicitante elabora y que Calidad autoriza primero la creación.
    roleModel: requesterElaborates(def) ? ('solicitante_elabora' as const) : ('calidad_asigna' as const),
    requestTypes: Object.entries(SGC_DOCUMENT_REQUEST_TYPE_LABELS).map(([value, label]) => ({ value, label })),
    fields: def.formFields.filter((f) => f.taskKey === null),
    steps: def.tasks.map((t) => ({ key: t.key, name: t.name, stepOrder: t.stepOrder, isEnabled: t.isEnabled, signature: t.signatureMeaning })),
  };
}

// ---------------------------------------------------------------------------
// Sprint 10 — capacitación opcional por solicitud (la confirma quien crea el documento o Calidad)
// ---------------------------------------------------------------------------

export async function setTrainingFlag(db: SgcDb, idRequest: number, input: { requiresTraining?: unknown; reason?: unknown }, actor: SgcActor, access: SgcCompanyAccess | null) {
  const me = lower(actor.email);
  const value = parseTrainingChoice(input.requiresTraining);
  if (value === null) throw new SgcError('Indique si la solicitud requiere capacitación (sí o no).');
  return db.$transaction(async (tx) => {
    const request = await lockRequest(tx, idRequest);
    if (request.status !== 'abierta') throw new SgcError('La solicitud no está abierta.', 409);
    const def = await loadDefinition(tx, request.id_flow_version);
    if (!canAssignParticipants(def, await assignerOf(tx, request, def, me, access), sgcAssignmentPolicy())) {
      throw new SgcError('La capacitación la SUGIERE el solicitante y la CONFIRMA quien crea el documento o Aseguramiento de Calidad.', 403);
    }
    const started = await tx.sgcTask.findFirst({ where: { id_request: idRequest, taskDef: { role: { in: [...SGC_TRAINING_LOCKED_ROLES] } } } });
    if (started) throw new SgcError('La capacitación ya no se cambia: empezó la preparación del material, la divulgación o la capacitación.', 409);
    const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 1000) : '';
    const now = new Date();
    const before = { confirmed: request.requires_training, suggested: request.requires_training_suggested };
    await tx.sgcRequest.update({ where: { id_request: idRequest }, data: { requires_training: value, training_confirmed_by: me, training_confirmed_at: now } });
    await addInteraction(tx, idRequest, 'estado', me, `Confirmó que la solicitud ${value ? 'SÍ' : 'NO'} requiere capacitación.${typeof request.requires_training_suggested === 'boolean' ? ` (El solicitante sugirió: ${request.requires_training_suggested ? 'sí' : 'no'}.)` : ''}${reason ? `\nMotivo: ${reason}` : ''}`);
    await writeSgcAudit(tx, {
      idCompany: request.id_company,
      actorEmail: me,
      action: SGC_AUDIT_ACTIONS.capacitacionBandera,
      entity: 'request',
      entityId: idRequest,
      before,
      after: { confirmed: value },
      detail: reason || null,
      ip: actor.ip,
      userAgent: actor.userAgent,
    });
    return { requiresTraining: value };
  }, TX_OPTS);
}
