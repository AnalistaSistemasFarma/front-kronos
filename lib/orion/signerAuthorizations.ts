import 'server-only';
import sql from 'mssql';
import { buildAppUrl, resolveEmailByUserId } from '../notificationEvents.js';
import { createAndSendNotifications } from '../notifications.js';
import type { OrionSignerState } from './types';
import { findUserIdByEmail } from './signerTasks';
import { getCurrentPendingSigner, signerSlotProgress } from './signerStatus';
import {
  buildOrionAuthResolution,
  buildOrionFileTaskMarker,
  parseOrionFileIdFromResolution,
} from './signerAuthMarkers';
import { ensureOrionSignerWorkflowTemplates } from './workflowTemplates';
import { isRequestClosedForOrion } from './internalTasks';
import { brandName, brandText } from '../brand/config';

type SqlPool = import('mssql').ConnectionPool;

export type FirmaAuthTemplate = {
  id: number;
  task: string;
  type_authorization: string;
};

/** Plantilla de autorización FIRMA del proceso (preferencia Empleado / genérica). */
export async function findFirmaAuthorizationTemplate(
  pool: SqlPool,
  requestId: number
): Promise<FirmaAuthTemplate | null> {
  const result = await pool.request().input('id_request', sql.Int, requestId).query(`
    SELECT TOP 1
      tpc.id,
      tpc.task,
      tp.type_authorization
    FROM process_category_request_general pcr
    INNER JOIN task_process_category tpc ON tpc.id_process_category = pcr.id_process_category
    INNER JOIN types_authorization tp ON tp.id = tpc.type_authorization
    WHERE pcr.id_request_general = @id_request
      AND tpc.is_authorization = 1
      AND tpc.type_authorization IS NOT NULL
      AND (
        LOWER(tp.type_authorization) LIKE N'%firma%'
        OR LOWER(tpc.task) LIKE N'%firma%'
        OR LOWER(tpc.task) LIKE N'%autorizaci%'
      )
    ORDER BY
      tpc.active DESC,
      CASE WHEN LOWER(tpc.task) LIKE N'%previa%' THEN 1 ELSE 0 END,
      CASE WHEN ISNULL(tpc.is_sequential, 0) = 0 THEN 0 ELSE 1 END,
      CASE
        WHEN LOWER(tp.type_authorization) LIKE N'%empleado%' THEN 0
        WHEN LOWER(tp.type_authorization) LIKE N'%aprobaci%' THEN 1
        ELSE 2
      END,
      ISNULL(tpc.display_order, 999),
      tpc.id
  `);

  return result.recordset[0] ?? null;
}

async function findExistingSignerAuth(
  pool: SqlPool,
  requestId: number,
  templateTaskId: number,
  userId: string,
  fileId: string
): Promise<number | null> {
  // Incluye status 2 (AUTORIZADO): si ya consumió la auth de este PDF y aún no firmó,
  // NO crear otra PENDIENTE (eso causa el bucle Autorizaciones ↔ Firmar).
  // Status 3 (rechazada) no cuenta: se puede volver a abrir.
  const result = await pool
    .request()
    .input('id_request', sql.Int, requestId)
    .input('id_task', sql.Int, templateTaskId)
    .input('id_user', sql.NVarChar(255), userId)
    .input('fileNeedle', sql.NVarChar(400), `[orionFile:${fileId}]`)
    .query(`
      SELECT TOP 1 id
      FROM task_request_general
      WHERE id_request_general = @id_request
        AND id_task = @id_task
        AND id_assigned = @id_user
        AND id_status <> 3
        AND CHARINDEX(@fileNeedle, ISNULL(resolution, N'')) > 0
        AND CHARINDEX(N'[orionAuth]', ISNULL(resolution, N'')) > 0
      ORDER BY
        CASE WHEN id_status NOT IN (2, 3) THEN 0 ELSE 1 END,
        id DESC
    `);

  return result.recordset[0]?.id ?? null;
}

/** Cierra PENDIENTES duplicadas del mismo user+file cuando ya hay una auth válida. */
async function closeDuplicatePendingSignerAuths(
  pool: SqlPool,
  params: {
    requestId: number;
    templateTaskId: number;
    userId: string;
    fileId: string;
    keepId: number;
  }
): Promise<void> {
  await pool
    .request()
    .input('id_request', sql.Int, params.requestId)
    .input('id_task', sql.Int, params.templateTaskId)
    .input('id_user', sql.NVarChar(255), params.userId)
    .input('fileNeedle', sql.NVarChar(400), `[orionFile:${params.fileId}]`)
    .input('keep_id', sql.Int, params.keepId)
    .input('id_executor', sql.NVarChar(255), params.userId)
    .query(`
      UPDATE task_request_general
      SET id_status = 2,
          end_date = GETDATE(),
          date_resolution = GETDATE(),
          id_executor_final = @id_executor,
          resolution = CONCAT(
            ISNULL(resolution, N''),
            N' [dedup] Cerrada: ya existía autorización para este documento'
          )
      WHERE id_request_general = @id_request
        AND id_task = @id_task
        AND id_assigned = @id_user
        AND id <> @keep_id
        AND id_status NOT IN (2, 3)
        AND CHARINDEX(@fileNeedle, ISNULL(resolution, N'')) > 0
        AND CHARINDEX(N'[orionAuth]', ISNULL(resolution, N'')) > 0
    `);
}

export type CreateOrionSignerAuthorizationsResult = {
  created: number;
  skipped: number;
  templateId: number | null;
  errors: string[];
};

/**
 * Tras "Enviar a firma" / avance de turno: crea autorización Kronos solo para el
 * firmante pendiente actual. El siguiente se crea al cerrar el turno anterior.
 *
 * Nota de producto: en la UI el firmante ve "Firmar" (no "Autorizar a sí mismo");
 * la auth se consume al registrar la firma (complete-sign) o desde /process/authorization.
 */
export async function createOrionSignerAuthorizations(
  pool: SqlPool,
  params: {
    requestId: number;
    fileId: string;
    fileName?: string | null;
    signers?: OrionSignerState[] | null;
    subject?: string | null;
    /** Solo el firmante pendiente actual (secuencial). Default true. */
    onlyCurrentTurn?: boolean;
    /** Todos los firmantes del documento (para contar las firmas de una misma persona). */
    documentSigners?: OrionSignerState[] | null;
  }
): Promise<CreateOrionSignerAuthorizationsResult> {
  const fileId = String(params.fileId || '').trim();
  if (!fileId) {
    return { created: 0, skipped: 0, templateId: null, errors: ['fileId vacío'] };
  }
  if (await isRequestClosedForOrion(pool, params.requestId)) {
    return { created: 0, skipped: 0, templateId: null, errors: [] };
  }

  const ensured = await ensureOrionSignerWorkflowTemplates(pool, params.requestId);
  const template =
    ensured.authTemplate ?? (await findFirmaAuthorizationTemplate(pool, params.requestId));
  if (!template) {
    return {
      created: 0,
      skipped: 0,
      templateId: null,
      errors: [
        'No hay plantilla de autorización en el proceso. Configure una tarea de autorización (is_authorization) para firmantes.',
      ],
    };
  }

  const allSigners = Array.isArray(params.signers) ? params.signers : [];
  const onlyCurrent = params.onlyCurrentTurn !== false;
  let signers = allSigners;
  if (onlyCurrent) {
    const current = getCurrentPendingSigner(allSigners);
    signers = current ? [current] : [];
  }
  let created = 0;
  let skipped = 0;
  const errors: string[] = [];
  const documentSigners = Array.isArray(params.documentSigners) ? params.documentSigners : allSigners;
  const docLabel = String(params.fileName || '').trim();
  const subjectLabel = String(params.subject || '').trim();

  for (const signer of signers) {
    const email = String(signer.email || '').trim();
    if (!email) continue;

    const user = await findUserIdByEmail(pool, email);
    if (!user) {
      errors.push(`Firmante sin usuario ${brandName()}: ${email}`);
      continue;
    }

    // La misma persona puede firmar varias veces el documento (varios slots).
    const progress = signerSlotProgress(documentSigners, email, signer);
    const multiLine =
      progress.total > 1
        ? `Este documento tiene ${progress.total} firmas suyas: le corresponde la ${progress.position || progress.done + 1} de ${progress.total}.`
        : null;

    const existing = await findExistingSignerAuth(
      pool,
      params.requestId,
      template.id,
      user.id,
      fileId
    );
    if (existing) {
      skipped += 1;
      // Si quedó alguna PENDIENTE duplicada con otra AUTORIZADA, cerrar las abiertas.
      await closeDuplicatePendingSignerAuths(pool, {
        requestId: params.requestId,
        templateTaskId: template.id,
        userId: user.id,
        fileId,
        keepId: existing,
      });
      // Su siguiente firma del mismo PDF no crea otra autorización (ya existe la de la
      // primera, y recrearla causaba el bucle Autorizaciones ↔ Firmar), pero sin aviso la
      // persona no se enteraba de que le faltaba firmar otra vez.
      if (progress.total > 1 && progress.done > 0) {
        try {
          const emailAddr = await resolveEmailByUserId(user.id);
          if (emailAddr) {
            await createAndSendNotifications([emailAddr], {
              title: docLabel
                ? `Le falta firmar: ${docLabel} (firma ${progress.position || progress.done + 1} de ${progress.total})`
                : `Le falta una firma (${progress.position || progress.done + 1} de ${progress.total})`,
              body: [
                `Solicitud #${params.requestId}`,
                multiLine,
                `Ya firmó ${progress.done}. Abra la solicitud y toque Tu turno para firmar de nuevo.`,
              ]
                .filter(Boolean)
                .join(' · '),
              url: buildAppUrl(
                `/process/request-general/view-request?id=${encodeURIComponent(String(params.requestId))}`
              ),
              tag: `orion-auth-${existing}-slot-${Number(signer.order) || progress.position}`,
            });
          }
        } catch (err) {
          console.warn('[orion/signerAuthorizations] Aviso de firma adicional falló:', err);
        }
      }
      continue;
    }

    const resolution = buildOrionAuthResolution({
      fileId,
      fileName: params.fileName,
      signerEmail: email,
    });

    const inserted = await pool
      .request()
      .input('id_request', sql.Int, params.requestId)
      .input('id_task', sql.Int, template.id)
      .input('id_user', sql.NVarChar(255), user.id)
      .input('resolution', sql.NVarChar(sql.MAX), resolution)
      .query(`
        INSERT INTO task_request_general
        (id_request_general, id_task, id_status, id_assigned, resolution)
        OUTPUT INSERTED.id
        VALUES (@id_request, @id_task, 4, @id_user, @resolution)
      `);

    const taskId = inserted.recordset[0]?.id as number | undefined;
    if (!taskId) {
      errors.push(`No se pudo crear autorización para ${email}`);
      continue;
    }

    created += 1;

    try {
      const emailAddr = await resolveEmailByUserId(user.id);
      if (emailAddr) {
        await createAndSendNotifications([emailAddr], {
          title: docLabel
            ? `Firmar${progress.total > 1 ? ` (${progress.total} firmas)` : ''}: ${docLabel}`
            : brandText('Autorizar firma · SynerLink'),
          body: [
            `Solicitud #${params.requestId}`,
            docLabel ? `Documento: ${docLabel}` : null,
            subjectLabel ? subjectLabel : null,
            multiLine,
            'Autorice en Autorizaciones para ver y firmar este PDF.',
          ]
            .filter(Boolean)
            .join(' · '),
          url: buildAppUrl(
            `/process/authorization?highlight=${encodeURIComponent(String(taskId))}${
              fileId ? `&orionFileId=${encodeURIComponent(fileId)}` : ''
            }`
          ),
          tag: `orion-auth-${taskId}`,
        });
      }
    } catch (err) {
      console.warn('[orion/signerAuthorizations] Notificación falló:', err);
    }
  }

  return { created, skipped, templateId: template.id, errors };
}

/**
 * Abre autorización Kronos + notificación solo para el firmante pendiente actual
 * (el siguiente turno tras cerrar el anterior).
 */
export async function openNextOrionSignerAuthorization(
  pool: SqlPool,
  params: {
    requestId: number;
    fileId: string;
    fileName?: string | null;
    signers?: OrionSignerState[] | null;
    subject?: string | null;
  }
): Promise<CreateOrionSignerAuthorizationsResult> {
  const current = getCurrentPendingSigner(params.signers);
  if (!current?.email) {
    return { created: 0, skipped: 0, templateId: null, errors: [] };
  }

  const result = await createOrionSignerAuthorizations(pool, {
    ...params,
    signers: [current],
    onlyCurrentTurn: false,
    documentSigners: params.signers,
  });

  if (result.errors.length > 0) {
    console.warn(
      '[orion/openNextAuth] Solicitud',
      params.requestId,
      'firmante',
      current.email,
      result.errors
    );
  }

  return result;
}

/**
 * ¿Tiene (o tuvo) una autorización Orion en esta solicitud?
 * Sirve para ver el flujo sin ser preparador de toda la empresa.
 */
export async function userHasOrionTaskOnRequest(
  pool: SqlPool,
  params: { requestId: number; userId: string; fileId?: string | null }
): Promise<boolean> {
  const uid = String(params.userId || '').trim();
  if (!uid || !Number.isInteger(params.requestId) || params.requestId <= 0) return false;
  const fileId = String(params.fileId || '').trim();
  const result = await pool
    .request()
    .input('id_request', sql.Int, params.requestId)
    .input('id_user', sql.NVarChar(255), uid)
    .query(`
      SELECT trg.resolution
      FROM task_request_general trg
      INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
      WHERE trg.id_request_general = @id_request
        AND trg.id_assigned = @id_user
        AND tpc.is_authorization = 1
        AND CHARINDEX(N'[orionAuth]', ISNULL(trg.resolution, N'')) > 0
    `);
  const rows = result.recordset as Array<{ resolution?: string | null }>;
  if (!rows.length) return false;
  if (!fileId) return true;
  return rows.some((row) => parseOrionFileIdFromResolution(row.resolution) === fileId);
}

/** ¿El usuario tiene autorización FIRMA pendiente para este fileId? */
export async function userHasPendingOrionSignerAuth(
  pool: SqlPool,
  params: { requestId: number; userId: string; fileId: string }
): Promise<boolean> {
  const map = await userHasPendingOrionSignerAuthBatch(pool, {
    requestId: params.requestId,
    userId: params.userId,
    fileIds: [params.fileId],
  });
  return Boolean(map[params.fileId]);
}

/** Una sola query para varios fileIds (evita N+1 en soft/lite). */
export async function userHasPendingOrionSignerAuthBatch(
  pool: SqlPool,
  params: { requestId: number; userId: string; fileIds: string[] }
): Promise<Record<string, boolean>> {
  const out: Record<string, boolean> = {};
  const fileIds = [...new Set(params.fileIds.map((f) => String(f || '').trim()).filter(Boolean))];
  for (const fid of fileIds) out[fid] = false;
  if (!params.userId || fileIds.length === 0) return out;

  const result = await pool
    .request()
    .input('id_request', sql.Int, params.requestId)
    .input('id_user', sql.NVarChar(255), params.userId)
    .query(`
      SELECT trg.resolution
      FROM task_request_general trg
      INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
      WHERE trg.id_request_general = @id_request
        AND trg.id_assigned = @id_user
        AND trg.id_status NOT IN (2, 3)
        AND tpc.is_authorization = 1
        AND CHARINDEX(N'[orionAuth]', ISNULL(trg.resolution, N'')) > 0
    `);

  for (const row of result.recordset as Array<{ resolution?: string | null }>) {
    const fid = parseOrionFileIdFromResolution(row.resolution);
    if (fid && fid in out) out[fid] = true;
  }
  return out;
}

/**
 * Si el usuario ya tiene una auth AUTORIZADA (status 2) para el PDF,
 * cierra cualquier PENDIENTE duplicada del mismo user+file (limpia el bucle).
 */
export async function reconcileDuplicateOrionSignerAuths(
  pool: SqlPool,
  params: { requestId: number; userId: string; fileIds: string[] }
): Promise<number> {
  const fileIds = [...new Set(params.fileIds.map((f) => String(f || '').trim()).filter(Boolean))];
  if (!params.userId || fileIds.length === 0) return 0;

  let closed = 0;
  for (const fileId of fileIds) {
    const result = await pool
      .request()
      .input('id_request', sql.Int, params.requestId)
      .input('id_user', sql.NVarChar(255), String(params.userId))
      .input('fileNeedle', sql.NVarChar(400), `[orionFile:${fileId}]`)
      .query(`
        SELECT trg.id, trg.id_status
        FROM task_request_general trg
        INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
        WHERE trg.id_request_general = @id_request
          AND trg.id_assigned = @id_user
          AND tpc.is_authorization = 1
          AND CHARINDEX(@fileNeedle, ISNULL(trg.resolution, N'')) > 0
          AND CHARINDEX(N'[orionAuth]', ISNULL(trg.resolution, N'')) > 0
          AND trg.id_status <> 3
        ORDER BY
          CASE WHEN trg.id_status = 2 THEN 0 ELSE 1 END,
          trg.id DESC
      `);

    const rows = result.recordset as Array<{ id: number; id_status: number }>;
    const hasAuthorized = rows.some((r) => Number(r.id_status) === 2);
    if (!hasAuthorized) continue;

    for (const row of rows) {
      if (Number(row.id_status) === 2) continue;
      await pool
        .request()
        .input('id', sql.Int, row.id)
        .input('id_user', sql.NVarChar(255), String(params.userId))
        .query(`
          UPDATE task_request_general
          SET id_status = 2,
              end_date = GETDATE(),
              date_resolution = GETDATE(),
              id_executor_final = @id_user,
              resolution = CONCAT(
                ISNULL(resolution, N''),
                N' [dedup] Cerrada: ya había autorización consumida'
              )
          WHERE id = @id AND id_status NOT IN (2, 3)
        `);
      closed += 1;
    }
  }
  return closed;
}

/**
 * Cierra la autorización FIRMA pendiente del usuario para este PDF
 * (p. ej. cuando complete-sign registra la firma: no hace falta pasar por /process/authorization).
 */
export async function closePendingOrionSignerAuth(
  pool: SqlPool,
  params: { requestId: number; userId: string; fileId: string }
): Promise<{ closed: number }> {
  const fileId = String(params.fileId || '').trim();
  if (!fileId || !params.userId) return { closed: 0 };

  const result = await pool
    .request()
    .input('id_request', sql.Int, params.requestId)
    .input('id_user', sql.NVarChar(255), String(params.userId))
    .input('fileNeedle', sql.NVarChar(400), `[orionFile:${fileId}]`)
    .query(`
      SELECT trg.id, trg.resolution
      FROM task_request_general trg
      INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
      WHERE trg.id_request_general = @id_request
        AND trg.id_assigned = @id_user
        AND trg.id_status NOT IN (2, 3)
        AND tpc.is_authorization = 1
        AND CHARINDEX(@fileNeedle, ISNULL(trg.resolution, N'')) > 0
        AND CHARINDEX(N'[orionAuth]', ISNULL(trg.resolution, N'')) > 0
    `);

  let closed = 0;
  for (const row of result.recordset) {
    await pool
      .request()
      .input('id', sql.Int, row.id)
      .input('id_user', sql.NVarChar(255), String(params.userId))
      .input(
        'resolution',
        sql.NVarChar(sql.MAX),
        String(row.resolution || '').trim() ||
          `[orionFile:${fileId}][orionAuth] Autorización consumida al firmar`
      )
      .query(`
        UPDATE task_request_general
        SET id_status = 2,
            end_date = GETDATE(),
            date_resolution = GETDATE(),
            id_executor_final = @id_user,
            resolution = @resolution
        WHERE id = @id AND id_status NOT IN (2, 3)
      `);
    closed += 1;
  }
  return { closed };
}

/**
 * Cierra una autorización por id de tarea (sin gate secuencial).
 * Solo el asignado (id_assigned) puede cerrarla; evita robar autorizaciones ajenas.
 */
export async function closeAuthorizationTaskById(
  pool: SqlPool,
  params: { taskId: number; userId: string }
): Promise<{
  closed: boolean;
  requestId: number | null;
  fileId: string | null;
  resolution: string | null;
}> {
  const loaded = await pool
    .request()
    .input('id', sql.Int, params.taskId)
    .input('id_user', sql.NVarChar(255), String(params.userId))
    .query(`
      SELECT
        trg.id,
        trg.id_request_general,
        trg.resolution,
        trg.id_status,
        trg.id_assigned,
        tpc.is_authorization
      FROM task_request_general trg
      INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
      WHERE trg.id = @id
        AND (
          trg.id_assigned = @id_user
          OR CAST(trg.id_assigned AS NVARCHAR(255)) = @id_user
        )
    `);

  const row = loaded.recordset[0];
  if (!row || !(Number(row.is_authorization) === 1 || row.is_authorization === true)) {
    return { closed: false, requestId: null, fileId: null, resolution: null };
  }
  if (Number(row.id_status) === 2 || Number(row.id_status) === 3) {
    return {
      closed: true,
      requestId: row.id_request_general ?? null,
      fileId: parseOrionFileIdFromResolution(row.resolution),
      resolution: row.resolution ?? null,
    };
  }

  const fileId = parseOrionFileIdFromResolution(row.resolution);
  const updated = await pool
    .request()
    .input('id', sql.Int, params.taskId)
    .input('id_user', sql.NVarChar(255), String(params.userId))
    .input(
      'resolution',
      sql.NVarChar(sql.MAX),
      String(row.resolution || '').trim() || '[orionAuth] Autorización consumida al firmar'
    )
    .query(`
      UPDATE task_request_general
      SET id_status = 2,
          end_date = GETDATE(),
          start_date = COALESCE(start_date, GETDATE()),
          date_resolution = GETDATE(),
          id_executor_final = @id_user,
          resolution = @resolution
      WHERE id = @id
        AND id_status NOT IN (2, 3)
        AND (
          id_assigned = @id_user
          OR CAST(id_assigned AS NVARCHAR(255)) = @id_user
        )
    `);

  const closed = Number(updated.rowsAffected?.[0] || 0) > 0;
  return {
    closed,
    requestId: row.id_request_general ?? null,
    fileId,
    resolution: row.resolution ?? null,
  };
}

export async function findOpenOrionSignTaskId(
  pool: SqlPool,
  params: { requestId: number; userId: string; fileId?: string | null }
): Promise<number | null> {
  const fileMarker = params.fileId ? `[orionFile:${params.fileId}]` : null;
  const result = await pool
    .request()
    .input('id_request', sql.Int, params.requestId)
    .input('id_user', sql.NVarChar(255), String(params.userId))
    .input('fileMarker', sql.NVarChar(200), fileMarker)
    .query(`
      SELECT TOP 1 trg.id
      FROM task_request_general trg
      WHERE trg.id_request_general = @id_request
        AND trg.id_assigned = @id_user
        AND trg.id_status NOT IN (2, 3)
        AND CHARINDEX(N'[orionAuth]', ISNULL(trg.resolution, N'')) = 0
        AND CHARINDEX(N'[orionReview]', ISNULL(trg.resolution, N'')) = 0
        AND (
          @fileMarker IS NULL
          OR CHARINDEX(@fileMarker, ISNULL(trg.resolution, N'')) > 0
          OR CHARINDEX(N'[orionFile:', ISNULL(trg.resolution, N'')) > 0
          OR CHARINDEX(N'Pendiente de firma', ISNULL(trg.resolution, N'')) > 0
        )
      ORDER BY
        CASE WHEN CHARINDEX(N'Pendiente de firma', ISNULL(trg.resolution, N'')) > 0 THEN 0 ELSE 1 END,
        trg.id DESC
    `);
  return result.recordset[0]?.id ?? null;
}
