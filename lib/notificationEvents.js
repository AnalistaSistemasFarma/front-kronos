import { sql, withMssqlPool } from './mssqlPool';
import { createAndSendNotifications } from './notifications.js';
import { brandText } from './brand/config';

const HELP_DESK_SUBPROCESS_ID = 1;
/** Estados de ticket cerrados (Resuelto / Cancelado) */
const TICKET_CLOSED_STATUS_IDS = [2, 3];
/** Estado de actividad resuelta */
const ACTIVITY_RESOLVED_STATUS_ID = 2;

export const TICKET_REASSIGNED_TITLE = 'Ticket reasignado · Mesa de ayuda';
export const TICKET_NEW_TITLE = 'Nuevo ticket · Mesa de ayuda';

export function isTicketReassignedNotification(notification) {
  const title = String(notification?.title ?? '');
  return title.includes('Ticket reasignado') && title.includes('Mesa de ayuda');
}

export function isHelpDeskTicketNotification(notification) {
  const title = String(notification?.title ?? '');
  const url = String(notification?.url ?? '');
  return (
    title.includes('Mesa de ayuda') ||
    url.includes('/process/help-desk/view-ticket') ||
    url.includes('view-ticket?id=')
  );
}

/** Técnicos de mesa de ayuda: solo notificaciones de ticket reasignado a ellos. */
export function filterNotificationsForUser(notifications, { isTechnician }) {
  if (!isTechnician) return notifications;
  return notifications.filter((n) => {
    if (!isHelpDeskTicketNotification(n)) return true;
    return isTicketReassignedNotification(n);
  });
}

/**
 * Elimina de la BD notificaciones de ticket obsoletas (nuevo, resuelto, etc.)
 * para técnicos. Solo deben conservar las de reasignación.
 */
export async function cleanupObsoleteTicketNotifications(pool, email) {
  if (!email?.trim()) return 0;

  const result = await pool
    .request()
    .input('email', sql.NVarChar(255), email.trim())
    .input('newTicketTitle', sql.NVarChar(255), TICKET_NEW_TITLE)
    .query(`
      DELETE FROM notifications
      WHERE email = @email
        AND (
          title = @newTicketTitle
          OR title LIKE N'Ticket resuelto%Mesa de ayuda%'
          OR title LIKE N'Ticket cancelado%Mesa de ayuda%'
          OR (
            (url LIKE N'%/process/help-desk/view-ticket%' OR url LIKE N'%view-ticket?id=%')
            AND title NOT LIKE N'Ticket reasignado%'
          )
          OR (
            title LIKE N'%Mesa de ayuda%'
            AND title NOT LIKE N'Ticket reasignado%'
          )
        )
    `);

  return result.rowsAffected?.[0] ?? 0;
}

/** Elimina notificaciones "Nuevo ticket" obsoletas para cualquier usuario. */
export async function cleanupDeprecatedNewTicketNotifications(pool, email) {
  if (!email?.trim()) return 0;

  const result = await pool
    .request()
    .input('email', sql.NVarChar(255), email.trim())
    .input('newTicketTitle', sql.NVarChar(255), TICKET_NEW_TITLE)
    .query(`DELETE FROM notifications WHERE email = @email AND title = @newTicketTitle`);

  return result.rowsAffected?.[0] ?? 0;
}

export function getAppBaseUrl() {
  const base =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.APP_URL ||
    process.env.MICROSOFTURI ||
    process.env.NEXTAUTH_URL ||
    '';
  return base.replace(/\/$/, '');
}

/** Ruta interna de la app (relativa). El cliente y el SW resuelven el origen al navegar. */
export function buildAppUrl(path) {
  return path.startsWith('/') ? path : `/${path}`;
}

/** URL absoluta solo para contextos externos (correo, enlaces fuera de la SPA). */
export function buildAbsoluteAppUrl(path) {
  const normalized = buildAppUrl(path);
  const base = getAppBaseUrl();
  return base ? `${base}${normalized}` : normalized;
}

/** No bloquea la respuesta HTTP si falla el envío. */
export function fireAndForgetNotification(promise) {
  Promise.resolve(promise).catch((err) => {
    console.error('[notificationEvents]', err);
  });
}

export async function resolveEmailByUserId(userId) {
  if (userId == null || userId === '') return null;
  return withMssqlPool(async (pool) => {
    const result = await pool
      .request()
      .input('id', sql.NVarChar(255), String(userId))
      .query(`SELECT TOP 1 email FROM [user] WHERE id = @id AND email IS NOT NULL`);
    return result.recordset[0]?.email ?? null;
  });
}

export async function resolveEmailByTechnicalId(technicalId) {
  if (technicalId == null || technicalId === '') return null;
  return withMssqlPool(async (pool) => {
    const result = await pool
      .request()
      .input('id', sql.Int, Number(technicalId))
      .query(`
      SELECT TOP 1 u.email
      FROM subprocess_user_company suc
      INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
      INNER JOIN [user] u ON u.id = cu.id_user
      WHERE suc.id_subprocess_user_company = @id AND u.email IS NOT NULL
    `);
    return result.recordset[0]?.email ?? null;
  });
}

export async function resolveHelpDeskTechnicianEmails() {
  return withMssqlPool(async (pool) => {
    const result = await pool
      .request()
      .input('subprocess', sql.Int, HELP_DESK_SUBPROCESS_ID)
      .query(`
      SELECT DISTINCT u.email
      FROM subprocess_user_company suc
      INNER JOIN subprocess s ON s.id_subprocess = suc.id_subprocess
      INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
      INNER JOIN [user] u ON u.id = cu.id_user
      WHERE s.id_subprocess = @subprocess AND u.email IS NOT NULL
    `);
    return [...new Set(result.recordset.map((r) => r.email).filter(Boolean))];
  });
}

async function sendToEmails(emails, payload) {
  const unique = [...new Set((emails || []).filter(Boolean))];
  if (unique.length === 0) return { saved: 0, pushed: 0 };
  return createAndSendNotifications(unique, payload);
}

export function isTicketClosedStatus(statusId) {
  return TICKET_CLOSED_STATUS_IDS.includes(Number(statusId));
}

export function isRequestClosedStatus(statusId) {
  return TICKET_CLOSED_STATUS_IDS.includes(Number(statusId));
}

export function isActivityResolvedStatus(statusId) {
  return Number(statusId) === ACTIVITY_RESOLVED_STATUS_ID;
}

async function resolveRequestStakeholderEmails(requestId, { excludeEmail } = {}) {
  if (!requestId) return [];
  return withMssqlPool(async (pool) => {
    const result = await pool.request().input('id', sql.Int, Number(requestId)).query(`
    SELECT DISTINCT u.email
    FROM requests_general rg
    INNER JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
    INNER JOIN user_process_category_request_general upcrg ON upcrg.id_process_category = pcrg.id_process_category
    INNER JOIN [user] u ON u.id = upcrg.id_user
    WHERE rg.id = @id AND u.email IS NOT NULL
    UNION
    SELECT ur.email
    FROM requests_general rg
    INNER JOIN [user] ur ON ur.id = rg.id_requester
    WHERE rg.id = @id AND ur.email IS NOT NULL
  `);
    return [...new Set(result.recordset.map((r) => r.email).filter(Boolean))].filter(
      (e) =>
        !excludeEmail ||
        String(e).trim().toLowerCase() !== String(excludeEmail).trim().toLowerCase()
    );
  });
}

/**
 * Ticket nuevo o reasignado a un técnico.
 */
export async function notifyTicketToTechnicians({
  caseId,
  subject,
  technicianId,
  isReassignment = false,
}) {
  let emails = [];

  if (technicianId) {
    const techEmail = await resolveEmailByTechnicalId(technicianId);
    if (techEmail) emails.push(techEmail);
  } else {
    emails = await resolveHelpDeskTechnicianEmails();
  }

  const title = isReassignment
    ? TICKET_REASSIGNED_TITLE
    : TICKET_NEW_TITLE;

  return sendToEmails(emails, {
    title,
    body: `#${caseId} — ${subject || 'Sin asunto'}`,
    url: buildAppUrl(`/process/help-desk/view-ticket?id=${caseId}`),
    tag: `ticket-${caseId}`,
  });
}

/**
 * Nueva solicitud: creador (confirmación) + encargado de proceso + usuarios con tareas.
 */
export async function notifyNewRequest({
  requestId,
  subject,
  processEmail,
  processEmails = [],
  taskEmails = [],
  creatorEmail = null,
  requestUrl,
}) {
  const viewUrl =
    requestUrl && String(requestUrl).trim()
      ? String(requestUrl).trim()
      : buildAppUrl(`/process/request-general/view-request?id=${requestId}&from=general-requests`);

  const creatorViewUrl = buildAppUrl(
    `/process/request-general/view-request?id=${requestId}&from=create-request`
  );

  const activitiesUrl = buildAppUrl(
    `/process/request-general/view-activities?requestId=${requestId}&from=assigned-activities`
  );

  const creator = creatorEmail
    ? String(creatorEmail).trim().toLowerCase()
    : null;

  const processList = [
    ...new Set(
      [...(processEmails || []), processEmail]
        .filter(Boolean)
        .map((e) => String(e).trim().toLowerCase())
        .filter(Boolean)
    ),
  ];
  const taskList = [...new Set((taskEmails || []).filter(Boolean))]
    .map((e) => String(e).trim().toLowerCase())
    .filter((e) => e && !processList.includes(e));

  const results = [];

  if (creator) {
    results.push(
      await sendToEmails([creator], {
        title: brandText('Solicitud creada · SynerLink'),
        body: `Tu solicitud #${requestId} — ${subject || 'Sin asunto'} fue registrada correctamente.`,
        url: creatorViewUrl,
        tag: `request-created-${requestId}`,
      })
    );
  }

  if (processList.length === 0 && taskList.length === 0 && !creator) {
    console.warn(
      `[notifyNewRequest] Solicitud #${requestId}: sin destinatarios (creador, encargado ni tareas).`
    );
    return results;
  }

  // Encargados: no duplicar el mismo mensaje si el creador también es encargado
  // (ya recibió confirmación; igual avisarles como “Nueva solicitud” si no son el creador).
  const processNotifyList = processList.filter((e) => e !== creator);
  if (processNotifyList.length > 0) {
    results.push(
      await sendToEmails(processNotifyList, {
        title: brandText('Nueva solicitud · SynerLink'),
        body: `#${requestId} — ${subject || 'Sin asunto'}`,
        url: viewUrl,
        tag: `request-${requestId}`,
      })
    );
  } else if (processList.length > 0 && creator && processList.includes(creator)) {
    // Creador = único encargado: la confirmación ya cubre el aviso en campana.
  }

  const taskNotifyList = taskList.filter((e) => e !== creator);
  if (taskNotifyList.length > 0) {
    results.push(
      await sendToEmails(taskNotifyList, {
        title: brandText('Actividad asignada · SynerLink'),
        body: `Tienes una actividad en la solicitud #${requestId} — ${subject || 'Sin asunto'}`,
        url: activitiesUrl,
        tag: `task-${requestId}`,
      })
    );
  }

  return results;
}

/**
 * Actividad reasignada manualmente a otro usuario.
 */
export async function notifyActivityAssigned({ taskId, userId, requestId, subject, taskName }) {
  const email = await resolveEmailByUserId(userId);
  if (!email) return { saved: 0, pushed: 0 };

  let resolvedRequestId = requestId != null && Number(requestId) > 0 ? Number(requestId) : null;
  let resolvedSubject = subject;
  let resolvedTaskName = taskName;

  if (!resolvedRequestId || !resolvedSubject || !resolvedTaskName) {
    const row = await withMssqlPool(async (pool) => {
      const info = await pool.request().input('id', sql.Int, Number(taskId)).query(`
      SELECT trg.id_request_general, rg.subject_request, tpc.task, trg.id AS task_request_id
      FROM task_request_general trg
      INNER JOIN requests_general rg ON rg.id = trg.id_request_general
      LEFT JOIN task_process_category tpc ON tpc.id = trg.id_task
      WHERE trg.id = @id
    `);
      return info.recordset[0];
    });

    if (row) {
      resolvedRequestId = resolvedRequestId ?? row.id_request_general;
      resolvedSubject = resolvedSubject ?? row.subject_request;
      resolvedTaskName = resolvedTaskName ?? row.task;
    }
  }

  const reqLabel = resolvedRequestId ? `#${resolvedRequestId}` : '';
  const taskLabel = resolvedTaskName ? ` · ${resolvedTaskName}` : '';

  return sendToEmails([email], {
    title: brandText('Actividad asignada · SynerLink'),
    body: `${reqLabel}${taskLabel}${resolvedSubject ? ` — ${resolvedSubject}` : ''}`.trim(),
    url: Number(taskId) > 0
      ? buildAppUrl(
          `/process/request-general/view-activities?id=${Number(taskId)}&from=assigned-activities`
        )
      : resolvedRequestId
        ? buildAppUrl(
            `/process/request-general/view-activities?requestId=${resolvedRequestId}&from=assigned-activities`
          )
        : buildAppUrl('/process/request-general/assigned-requests?type=tasks'),
    tag: `activity-task-${taskId}`,
  });
}

/**
 * Aviso a firmantes Orion cuando el documento entra en flujo de firma.
 * El firmante en turno NO recibe aviso aquí: ya lo recibe una sola vez al crearse su
 * autorización ("Firmar: {archivo}", lib/orion/signerAuthorizations.ts). Solo si esa
 * autorización no se pudo crear (`notifyCurrent`) se le avisa "Le toca firmar" desde aquí.
 * El resto recibe "Incluido como firmante".
 * @param {{ requestId: number, subject?: string|null, signerEmails?: string[], currentSignerEmail?: string|null, notifyCurrent?: boolean, fileId?: string|null, fileName?: string|null }} params
 */
export async function notifyOrionSignerInvited({
  requestId,
  subject,
  signerEmails,
  currentSignerEmail,
  notifyCurrent = false,
  fileId,
  fileName,
}) {
  const emails = Array.isArray(signerEmails) ? signerEmails : [];
  const qs = new URLSearchParams({
    id: String(requestId),
    from: 'general-requests',
  });
  if (fileId) qs.set('orionFileId', String(fileId));
  const viewUrl = buildAppUrl(`/process/request-general/view-request?${qs.toString()}`);
  const current = String(currentSignerEmail || '')
    .trim()
    .toLowerCase();
  const unique = [...new Set(emails.map((e) => String(e || '').trim()).filter(Boolean))];
  const docLabel = String(fileName || '').trim();
  const subjectLabel = String(subject || '').trim() || 'Sin asunto';

  let saved = 0;
  let pushed = 0;

  // Firmante en turno: solo de respaldo, cuando no se le creó la autorización (que ya avisa).
  // Antes se enviaba siempre y el firmante recibía dos avisos por el mismo envío.
  if (current && notifyCurrent) {
    const turnQs = new URLSearchParams({ from: 'authorization' });
    if (fileId) turnQs.set('orionFileId', String(fileId));
    const turnResult = await sendToEmails([current], {
      title: docLabel ? `Le toca firmar: ${docLabel}` : brandText('Le toca firmar · SynerLink'),
      body: [
        `Solicitud #${requestId}`,
        docLabel ? `Documento: ${docLabel}` : null,
        subjectLabel,
        'Abra Autorizaciones, autorice y firme este archivo.',
      ]
        .filter(Boolean)
        .join(' · '),
      url: buildAppUrl(`/process/authorization?${turnQs.toString()}`),
      tag: `orion-turn-${requestId}-${fileId || 'doc'}-${current}`,
    });
    saved += turnResult.saved ?? 0;
    pushed += turnResult.pushed ?? 0;
  }

  for (const email of unique) {
    if (email.toLowerCase() === current) continue;

    const result = await sendToEmails([email], {
      title: docLabel
        ? `Incluido como firmante · ${docLabel}`
        : brandText('Incluido como firmante · SynerLink'),
      body: [
        `Solicitud #${requestId}`,
        docLabel ? `Documento: ${docLabel}` : null,
        subjectLabel,
        'Recibirá aviso en Autorizaciones cuando sea su turno.',
      ]
        .filter(Boolean)
        .join(' · '),
      url: viewUrl,
      tag: `orion-signer-${requestId}-${fileId || 'doc'}-${email.toLowerCase()}`,
    });
    saved += result.saved ?? 0;
    pushed += result.pushed ?? 0;
  }

  return { saved, pushed };
}

/**
 * Progreso del flujo GSS Firma → campana + push al solicitante y encargados del proceso.
 * @param {{
 *   requestId: number,
 *   subject?: string|null,
 *   fileName?: string|null,
 *   fileId?: string|null,
 *   event: 'sent'|'signer_completed'|'turn'|'all_signed'|'rejected'|'returned',
 *   signerLabel?: string|null,
 *   positionLabel?: string|null,
 *   nextSignerEmail?: string|null,
 *   excludeEmail?: string|null,
 *   excludeEmails?: string[]|null,
 * }} params
 */
export async function notifyOrionSignatureProgress({
  requestId,
  subject,
  fileName,
  fileId,
  event,
  signerLabel,
  positionLabel,
  nextSignerEmail,
  excludeEmail,
  excludeEmails,
}) {
  if (!requestId) return { saved: 0, pushed: 0 };

  const excludeSet = new Set(
    [excludeEmail, ...(Array.isArray(excludeEmails) ? excludeEmails : [])]
      .map((e) => String(e || '').trim().toLowerCase())
      .filter(Boolean)
  );

  const emails = (await resolveRequestStakeholderEmails(requestId, {})).filter(
    (e) => !excludeSet.has(String(e || '').trim().toLowerCase())
  );

  if (emails.length === 0) return { saved: 0, pushed: 0 };

  const docPart = fileName ? ` · ${fileName}` : '';
  const subjectPart = subject ? ` — ${subject}` : '';
  const qs = new URLSearchParams({
    id: String(requestId),
    from: 'general-requests',
  });
  const fid = String(fileId || '').trim();
  if (fid) qs.set('orionFileId', fid);
  const viewUrl = buildAppUrl(`/process/request-general/view-request?${qs.toString()}`);

  let title = brandText('Firma digital · SynerLink');
  let body = `Solicitud #${requestId}${docPart}${subjectPart}`;
  let tag = `orion-progress-${requestId}-${event}-${Date.now()}`;

  switch (event) {
    case 'sent':
      title = brandText('Documento enviado a firma · SynerLink');
      body = `Solicitud #${requestId}${docPart}${subjectPart}. El flujo de firma comenzó.`;
      tag = `orion-sent-${requestId}-${fileName || 'doc'}`;
      break;
    case 'signer_completed':
      title = brandText('Firma avanzada · SynerLink');
      body = `Solicitud #${requestId}${docPart}: ${
        positionLabel || 'un firmante'
      }${signerLabel ? ` (${signerLabel})` : ''} completó su firma.`;
      tag = `orion-signed-${requestId}-${positionLabel || 'x'}-${Date.now()}`;
      break;
    case 'turn':
      title = brandText('Siguiente firmante · SynerLink');
      body = `Solicitud #${requestId}${docPart}: turno de ${
        nextSignerEmail || 'siguiente firmante'
      }.`;
      tag = `orion-turn-${requestId}-${String(nextSignerEmail || 'next').toLowerCase()}`;
      break;
    case 'all_signed':
      title = brandText('Documento firmado por completo · SynerLink');
      body = `Solicitud #${requestId}${docPart}${subjectPart}. Todos los firmantes completaron la firma.`;
      tag = `orion-complete-${requestId}-${fileName || 'doc'}`;
      break;
    case 'rejected':
      title = brandText('Documento rechazado · SynerLink');
      body = `Solicitud #${requestId}${docPart}${subjectPart}. Un firmante rechazó el documento.`;
      tag = `orion-rejected-${requestId}`;
      break;
    case 'returned':
      title = brandText('Documento devuelto · SynerLink');
      body = `Solicitud #${requestId}${docPart}${subjectPart}. Devuelto para corrección.`;
      tag = `orion-returned-${requestId}-${Date.now()}`;
      break;
    default:
      break;
  }

  return sendToEmails(emails, { title, body, url: viewUrl, tag });
}

/**
 * Ticket cerrado (Resuelto o Cancelado) — notifica al solicitante.
 */
export async function notifyTicketClosed({ caseId, subject, requesterUserId, statusId }) {
  const email = await resolveEmailByUserId(requesterUserId);
  if (!email) return { saved: 0, pushed: 0 };

  const isCancelled = Number(statusId) === 3;
  const title = isCancelled
    ? 'Ticket cancelado · Mesa de ayuda'
    : 'Ticket resuelto · Mesa de ayuda';
  const statusLabel = isCancelled ? 'cancelado' : 'resuelto';

  return sendToEmails([email], {
    title,
    body: `#${caseId} — ${subject || 'Sin asunto'} (${statusLabel})`,
    url: buildAppUrl(`/process/help-desk/view-ticket?id=${caseId}`),
    tag: `ticket-closed-${caseId}`,
  });
}

/**
 * Solicitud cerrada (Resuelto o Cancelado) — notifica al solicitante.
 */
export async function notifyRequestClosed({ requestId, subject, requesterUserId, statusId }) {
  const email = await resolveEmailByUserId(requesterUserId);
  if (!email) {
    console.warn(
      `[notifyRequestClosed] Sin email para solicitante (requestId=${requestId}, requesterUserId=${requesterUserId})`
    );
    return { saved: 0, pushed: 0 };
  }

  const isCancelled = Number(statusId) === 3;
  const title = isCancelled
    ? brandText('Solicitud cancelada · SynerLink')
    : brandText('Solicitud resuelta · SynerLink');
  const statusLabel = isCancelled ? 'cancelada' : 'resuelta';

  return sendToEmails([email], {
    title,
    body: `#${requestId} — ${subject || 'Sin asunto'} (${statusLabel})`,
    url: buildAppUrl(
      `/process/request-general/view-request?id=${requestId}&from=general-requests`
    ),
    tag: `request-closed-${requestId}`,
  });
}

/**
 * Actividad marcada como resuelta — notifica creador de la solicitud y encargados del proceso.
 */
export async function notifyActivityResolved({
  taskId,
  requestId,
  subject,
  taskName,
  executorUserId,
}) {
  let resolvedRequestId = requestId;
  let resolvedSubject = subject;
  let resolvedTaskName = taskName;

  if (!resolvedRequestId || !resolvedSubject || !resolvedTaskName) {
    const row = await withMssqlPool(async (pool) => {
      const info = await pool.request().input('id', sql.Int, Number(taskId)).query(`
      SELECT trg.id_request_general, rg.subject_request, tpc.task
      FROM task_request_general trg
      INNER JOIN requests_general rg ON rg.id = trg.id_request_general
      LEFT JOIN task_process_category tpc ON tpc.id = trg.id_task
      WHERE trg.id = @id
    `);
      return info.recordset[0];
    });

    if (row) {
      resolvedRequestId = resolvedRequestId ?? row.id_request_general;
      resolvedSubject = resolvedSubject ?? row.subject_request;
      resolvedTaskName = resolvedTaskName ?? row.task;
    }
  }

  const executorEmail = executorUserId
    ? await resolveEmailByUserId(executorUserId)
    : null;

  const emails = await resolveRequestStakeholderEmails(resolvedRequestId, {
    excludeEmail: executorEmail,
  });

  if (emails.length === 0) return { saved: 0, pushed: 0 };

  const reqLabel = resolvedRequestId ? `#${resolvedRequestId}` : '';
  const taskLabel = resolvedTaskName ? ` · ${resolvedTaskName}` : '';

  return sendToEmails(emails, {
    title: brandText('Actividad resuelta · SynerLink'),
    body: `${reqLabel}${taskLabel}${resolvedSubject ? ` — ${resolvedSubject}` : ''}`.trim(),
    url: resolvedRequestId
      ? buildAppUrl(
          `/process/request-general/view-request?id=${resolvedRequestId}&from=general-requests`
        )
      : buildAppUrl('/process/request-general/assigned-requests?type=tasks'),
    tag: `activity-resolved-${taskId}`,
  });
}

/**
 * «Enviar recordatorio» (2026-11-24, Calidad OLP: a nudge like «when will you deliver the report?»): bell and push
 * notice to the assignee of an open activity, saying who sent the reminder.
 */
export async function notifyActivityReminder({ taskId, userId, requestId, subject, taskName, fromName }) {
  const email = await resolveEmailByUserId(userId);
  if (!email) return { saved: 0, pushed: 0 };
  const reqLabel = requestId ? `#${requestId}` : '';
  return sendToEmails([email], {
    title: brandText('Recordatorio · SynerLink'),
    body: `${fromName ? `${fromName} le recuerda: ` : ''}${reqLabel}${taskName ? ` · ${taskName}` : ''}${subject ? ` — ${subject}` : ''}`.trim(),
    url: buildAppUrl(`/process/request-general/view-activities?id=${Number(taskId)}&from=assigned-activities`),
    tag: `activity-reminder-${taskId}`,
  });
}

/**
 * @param {{ requestId: number, consecutive?: string|null, subject?: string|null, overdue?: {label:string,due:string}[], dueSoon?: {label:string,due:string}[] }} params
 * Committed dates of an action plan (2026-11-26): daily notice to the assignees of the open activities and to the
 * process owner, with the overdue actions and the ones due soon.
 */
export async function notifyCommittedDates({ requestId, consecutive, subject, overdue = [], dueSoon = [] }) {
  const emails = await withMssqlPool(async (pool) => {
    const r = await pool.request().input('id', sql.Int, Number(requestId)).query(`
      SELECT DISTINCT u.email FROM task_request_general trg INNER JOIN [user] u ON u.id = trg.id_assigned
      WHERE trg.id_request_general = @id AND trg.id_status NOT IN (2, 3) AND u.email IS NOT NULL`);
    return r.recordset.map((x) => x.email);
  });
  const stake = await resolveRequestStakeholderEmails(requestId);
  const all = [...new Set([...emails, ...stake].map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
  if (!all.length) return { saved: 0, pushed: 0 };
  const parts = [];
  if (overdue.length) parts.push(`${overdue.length} vencida(s): ${overdue.slice(0, 3).map((o) => `${o.label} (${o.due})`).join('; ')}`);
  if (dueSoon.length) parts.push(`${dueSoon.length} por vencer: ${dueSoon.slice(0, 3).map((o) => `${o.label} (${o.due})`).join('; ')}`);
  return sendToEmails(all, {
    title: overdue.length ? brandText('Acciones vencidas · SynerLink') : brandText('Acciones por vencer · SynerLink'),
    body: `${consecutive || `#${requestId}`}${subject ? ` — ${subject}` : ''}: ${parts.join(' · ')}`,
    url: buildAppUrl(`/process/request-general/view-request?id=${Number(requestId)}`),
    tag: `committed-dates-${requestId}`,
  });
}
