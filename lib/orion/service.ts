import sql from 'mssql';
import { ORION_SIGNATURE_FIELD_TYPE } from './fieldType';
import {
  adoptLegacyOrionDocument,
  allPreparedOrionDocumentsSigned,
  anyOrionDocumentRejected,
  emptyOrionFormBag,
  findOrionDocumentByExternalRef,
  findOrionDocumentByOrionId,
  getOrionDocumentFromBag,
  hasOrionActiveSignFlow,
  isOrionDocumentDeleted,
  mergeOrionSignatureState,
  normalizeOrionFingerprintRequirements,
  preserveOrionFingerprintPrefs,
  parseOrionSignatureBagBag,
  resolveOrionSignatureIntent,
  serializeOrionSignatureBagBag,
  setOrionDocumentInBag,
} from './formValue';
import type { OrionDocumentResponse, OrionSignatureBagBag, OrionSignatureState } from './types';
import {
  ORION_LEGACY_FILE_ID,
  buildOrionExternalRef,
  getOrionConfig,
  getOrionDefaultCreatedByEmail,
  getOrionSignatureProfileUrl,
  parseFileIdFromExternalRef,
  resolveOrionTenantId,
} from './config';
import {
  isOrionErrorCode,
  looksLikeFingerprintNotRegistered,
  orionErrorMessage,
} from './errorCodes';
import { nextOrionSubversionLabel, resolveOrionVersionLabel } from './versionLabel';
import { markReviewReturned, resetReviewForNewVersion } from './reviewState';
import {
  fireAndForgetOrionDocumentEvent,
  replayPendingOrionDocumentEvents,
} from './documentEvents';
import { replaceOneDriveItemContent } from '../onedrive/graphFolderUpload';
import { indexOrionDocumentsInBackground } from './documentIndex';
import { acceptOrionSignerTurn, assignOrionSigners, buildOrionSignedFileApiUrl, createOrionDocument, getOrionDocument, getOrionDocumentByRef, getOrionFingerprintProfileUrl, getOrionPersonConsent, rebuildOrionSignedPdf, resolveOrionAbsoluteUrl, returnOrionDocument, saveOrionSignatureFields } from './client';
import { isAllowedServerPdfFetchUrl } from './signedFileAccess';
import { deleteOneDriveItem } from '../onedrive/graphFolderUpload';
import { mapOrionFieldsToPlacements, normalizeFieldsForStorage, normalizeValidatorFields, parseEmbedTokenFromUrl, splitValidatorFields, toOrionSignatureFields, type SignatureFieldPlacement } from './signatureFields';
import { advanceSequentialTask } from '../workflow/advanceSequentialTask.js';
import {
  applyOrionVersionHistory,
  ensureOriginalOrionVersion,
  rebuildOrionVersionHistory,
} from './documentVersions';
import { ensureValidatedWatermarkVersion } from './applyWatermark';
import {
  allSignersCompleted,
  allSlotsCompletedForEmail,
  getCurrentPendingSigner,
  isSignerCompleted,
  newlyCompletedSigners,
  orderedSigners,
  signerSlotKey,
} from './signerStatus';
import {
  cancelOpenSignerTasks,
  findOrionSignatureTaskTemplate,
  syncOrionSignerTasks,
} from './signerTasks';
import { openNextOrionSignerAuthorization } from './signerAuthorizations';
import {
  closeRequestWhenAllSigned,
  isSignatureTaskName,
  resolveSignatureTasksOnSigned,
} from './autoCloseOnSigned';
import { useGetMicrosoftToken as getMicrosoftToken } from '../../components/microsoft-365/useGetMicrosoftToken.jsx';
import type { SignerAcceptIdentity } from './signerIdentity';
import { normalizeSignerIdentity } from './signerIdentity';
import {
  BIOMETRIC_CONSENT_REQUIRED_MESSAGE,
  BIOMETRIC_CONSENT_VERSION,
  SIGNING_LEGAL_CONSENT_REQUIRED_MESSAGE,
} from './signingLegalConsent';
import {
  fireAndForgetNotification,
  notifyOrionSignatureProgress,
} from '../notificationEvents.js';
import {
  applyPendingSignerTurnDeadline,
  isSignerTurnExpired,
} from './signerDeadline';
import { brandName, brandText } from '../brand/config';

type SqlPool = import('mssql').ConnectionPool;
type SqlTransaction = import('mssql').Transaction;

/** Descarga el PDF original desde URL pública o OneDrive (item id = fileId). */
export async function resolveOriginalPdfBase64(params: {
  fileId: string;
  originalFileUrl?: string | null;
  versions?: OrionSignatureState['versions'];
}): Promise<{ base64: string | null; sourceUrl: string | null }> {
  const tryUrl = async (url: string): Promise<string | null> => {
    if (!isAllowedServerPdfFetchUrl(url)) return null;
    try {
      const res = await fetch(url, { cache: 'no-store', redirect: 'manual' });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc || !isAllowedServerPdfFetchUrl(loc)) return null;
        const follow = await fetch(loc, { cache: 'no-store', redirect: 'error' });
        if (!follow.ok) return null;
        const buf = Buffer.from(await follow.arrayBuffer());
        return buf.byteLength > 0 ? buf.toString('base64') : null;
      }
      if (!res.ok) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.byteLength > 0 ? buf.toString('base64') : null;
    } catch {
      return null;
    }
  };

  const candidates = [
    String(params.originalFileUrl || '').trim(),
    String(params.versions?.find((v) => v.kind === 'original')?.url || '').trim(),
  ].filter(Boolean);

  for (const url of candidates) {
    const base64 = await tryUrl(url);
    if (base64) return { base64, sourceUrl: url };
  }

  const fileId = String(params.fileId || '').trim();
  const graph = String(process.env.MICROSOFTGRAPHUSERROUTE || '').trim();
  if (!fileId || !graph || fileId === ORION_LEGACY_FILE_ID) {
    return { base64: null, sourceUrl: null };
  }

  try {
    const token = await getMicrosoftToken();
    const metaRes = await fetch(`${graph}items/${encodeURIComponent(fileId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (metaRes.ok) {
      const meta = (await metaRes.json()) as {
        '@microsoft.graph.downloadUrl'?: string;
        webUrl?: string;
      };
      const downloadUrl = String(meta['@microsoft.graph.downloadUrl'] || '').trim();
      if (downloadUrl) {
        const base64 = await tryUrl(downloadUrl);
        if (base64) return { base64, sourceUrl: downloadUrl };
      }
    }

    const contentRes = await fetch(`${graph}items/${encodeURIComponent(fileId)}/content`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
      redirect: 'follow',
    });
    if (contentRes.ok) {
      const buf = Buffer.from(await contentRes.arrayBuffer());
      if (buf.byteLength > 0) {
        return { base64: buf.toString('base64'), sourceUrl: contentRes.url || null };
      }
    }
  } catch (err) {
    console.warn('[orion] resolveOriginalPdfBase64 OneDrive:', err);
  }

  return { base64: null, sourceUrl: null };
}

/**
 * Cuando el PDF ya está firmado por completo, Orion es canónico y se libera
 * la copia OneDrive SynerLink. Se conserva durante Preparar / envío / firmas
 * parciales: Orion signed-file responde 409 hasta la 1.ª firma y el preview
 * de ubicaciones necesita el adjunto SynerLink.
 */
export async function releaseSynerlinkOneDriveCopyAfterOrionPrepare(
  fileId: string
): Promise<void> {
  const id = String(fileId || '').trim();
  if (!id || id === ORION_LEGACY_FILE_ID) return;
  try {
    const token = await getMicrosoftToken();
    if (!token) return;
    await deleteOneDriveItem(token, id);
    console.log(`[orion] Copia OneDrive SynerLink liberada tras firma completa fileId=${id}`);
  } catch (err) {
    console.warn('[orion] No se pudo liberar OneDrive tras firma completa:', err);
  }
}

export type RequestOrionContext = {
  id: number;
  id_company: number;
  subject_request: string;
  process: string | null;
  category: string | null;
  requester_email: string | null;
  id_requester: string | null;
  company_name: string | null;
  id_process_category: number | null;
  id_category_request: number | null;
  /** Departamento del solicitante (department_user); las solicitudes no guardan uno propio. */
  department_name: string | null;
};

export async function getRequestOrionContext(
  pool: SqlPool,
  requestId: number
): Promise<RequestOrionContext | null> {
  const result = await pool
    .request()
    .input('id', sql.Int, requestId)
    .query(`
      SELECT TOP 1
        rg.id,
        rg.id_company,
        rg.subject_request,
        pc.process,
        cr.category,
        u.email AS requester_email,
        rg.id_requester,
        c.company AS company_name,
        pcr.id_process_category,
        pc.id_category_request,
        (
          SELECT TOP 1 d.department
          FROM department_user du
          INNER JOIN department d ON d.id_department = du.id_department
          WHERE du.id_user = rg.id_requester
          ORDER BY du.id
        ) AS department_name
      FROM requests_general rg
      LEFT JOIN process_category_request_general pcr ON pcr.id_request_general = rg.id
      LEFT JOIN process_category pc ON pc.id = pcr.id_process_category
      LEFT JOIN category_request cr ON cr.id = pc.id_category_request
      LEFT JOIN [user] u ON u.id = rg.id_requester
      LEFT JOIN company c ON c.id_company = rg.id_company
      WHERE rg.id = @id
    `);
  const row = result.recordset[0];
  if (!row) return null;
  return {
    ...row,
    id_process_category:
      row.id_process_category != null ? Number(row.id_process_category) : null,
    id_category_request:
      row.id_category_request != null ? Number(row.id_category_request) : null,
    department_name: row.department_name ?? null,
  };
}

export async function findOrionSignatureField(
  pool: SqlPool,
  requestId: number
): Promise<{ id_form_field: number; value_text: string | null; rfv_id: number | null } | null> {
  const result = await pool
    .request()
    .input('id', sql.Int, requestId)
    .input('fieldType', sql.NVarChar(30), ORION_SIGNATURE_FIELD_TYPE)
    .query(`
      SELECT TOP 1
        pff.id AS id_form_field,
        rfv.id AS rfv_id,
        rfv.value_text
      FROM process_category_request_general pcr
      INNER JOIN process_form_field pff ON pff.id_process_category = pcr.id_process_category
      LEFT JOIN request_form_value rfv
        ON rfv.id_form_field = pff.id AND rfv.id_request_general = @id
      WHERE pcr.id_request_general = @id
        AND pff.field_type = @fieldType
        AND pff.active = 1
      ORDER BY pff.display_order, pff.id
    `);
  return result.recordset[0] ?? null;
}

/**
 * Asegura campo orion_signature en el proceso de la solicitud
 * (solicitudes normales sin plantilla FIRMA previa).
 */
export async function ensureOrionSignatureFieldForRequest(
  pool: SqlPool,
  requestId: number
): Promise<{ id_form_field: number; value_text: string | null; rfv_id: number | null }> {
  const existing = await findOrionSignatureField(pool, requestId);
  if (existing) return existing;

  const pc = await pool
    .request()
    .input('id', sql.Int, requestId)
    .query(`
      SELECT TOP 1 id_process_category
      FROM process_category_request_general
      WHERE id_request_general = @id
      ORDER BY id
    `);
  const idProcessCategory = Number(pc.recordset[0]?.id_process_category);
  if (!Number.isInteger(idProcessCategory) || idProcessCategory <= 0) {
    throw Object.assign(
      new Error('La solicitud no tiene proceso asociado para firma digital'),
      { status: 422 }
    );
  }

  const found = await pool
    .request()
    .input('pc', sql.Int, idProcessCategory)
    .input('fieldType', sql.NVarChar(30), ORION_SIGNATURE_FIELD_TYPE)
    .query(`
      SELECT TOP 1 id, active
      FROM process_form_field
      WHERE id_process_category = @pc AND field_type = @fieldType
      ORDER BY id
    `);

  let formFieldId = Number(found.recordset[0]?.id);
  if (Number.isInteger(formFieldId) && formFieldId > 0) {
    if (!(Number(found.recordset[0]?.active) === 1 || found.recordset[0]?.active === true)) {
      await pool
        .request()
        .input('id', sql.Int, formFieldId)
        .query(`UPDATE process_form_field SET active = 1 WHERE id = @id`);
    }
  } else {
    const inserted = await pool
      .request()
      .input('pc', sql.Int, idProcessCategory)
      .input('label', sql.NVarChar(255), 'Firma digital')
      .input('fieldType', sql.NVarChar(30), ORION_SIGNATURE_FIELD_TYPE)
      .query(`
        INSERT INTO process_form_field
          (id_process_category, field_label, field_type, required, active, display_order)
        OUTPUT INSERTED.id
        VALUES (@pc, @label, @fieldType, 0, 1, 900)
      `);
    formFieldId = Number(inserted.recordset[0]?.id);
  }

  if (!Number.isInteger(formFieldId) || formFieldId <= 0) {
    throw Object.assign(new Error('No se pudo crear el campo de firma digital'), {
      status: 500,
    });
  }

  return {
    id_form_field: formFieldId,
    value_text: null,
    rfv_id: null,
  };
}

export async function upsertOrionFormBag(
  executor: SqlPool | SqlTransaction,
  requestId: number,
  formFieldId: number,
  bag: OrionSignatureBagBag
): Promise<void> {
  const valueText = serializeOrionSignatureBagBag(bag);
  const req = executor instanceof sql.Transaction ? new sql.Request(executor) : executor.request();

  const existing = await req
    .input('id_request', sql.Int, requestId)
    .input('id_field', sql.Int, formFieldId)
    .query(`
      SELECT TOP 1 id FROM request_form_value
      WHERE id_request_general = @id_request AND id_form_field = @id_field
    `);

  if (existing.recordset[0]?.id) {
    await (executor instanceof sql.Transaction ? new sql.Request(executor) : executor.request())
      .input('id', sql.Int, existing.recordset[0].id)
      .input('value_text', sql.NVarChar(sql.MAX), valueText)
      .query(`UPDATE request_form_value SET value_text = @value_text WHERE id = @id`);
  } else {
    await (executor instanceof sql.Transaction ? new sql.Request(executor) : executor.request())
      .input('id_request', sql.Int, requestId)
      .input('id_field', sql.Int, formFieldId)
      .input('value_text', sql.NVarChar(sql.MAX), valueText)
      .query(`
        INSERT INTO request_form_value (id_request_general, id_form_field, value_text)
        VALUES (@id_request, @id_field, @value_text)
      `);
  }

  const indexPool =
    executor instanceof sql.Transaction
      ? (executor as unknown as { parent?: SqlPool }).parent
      : executor;
  if (indexPool) indexOrionDocumentsInBackground(indexPool, requestId, bag.documents);
}

/** @deprecated Usar upsertOrionFormBag con bag completo. */
export async function upsertOrionFormValue(
  executor: SqlPool | SqlTransaction,
  requestId: number,
  formFieldId: number,
  state: OrionSignatureState
): Promise<void> {
  const fileId = String(state.fileId || ORION_LEGACY_FILE_ID);
  const bag = setOrionDocumentInBag(emptyOrionFormBag(), fileId, state);
  await upsertOrionFormBag(executor, requestId, formFieldId, bag);
}

function mapOrionResponseToState(
  externalRef: string,
  doc: OrionDocumentResponse,
  fileId?: string,
  fileName?: string | null
): OrionSignatureState {
  const orionDocumentId = doc.orionDocumentId;
  const signers = (doc.signers ?? []).map((s) => ({
    ...s,
    // Orion entrega /sign/{token}; persistimos URL absoluta para invitar/copiar.
    signUrl: resolveOrionAbsoluteUrl(s.signUrl) || s.signUrl || null,
  }));
  return {
    orionDocumentId,
    externalRef: doc.externalRef ?? externalRef,
    fileId,
    fileName: fileName ?? null,
    status: doc.status,
    embedUrl: doc.embedUrl ?? null,
    signedFileUrl: doc.signedFileUrl ?? null,
    signedAt: doc.signedAt ?? null,
    signers,
    auditSummary: doc.auditSummary ?? null,
    ...(doc.signatureFields
      ? { signatureFields: mapOrionFieldsToPlacements(doc.signatureFields, orionDocumentId) }
      : {}),
  };
}

export async function loadOrionFormBag(
  pool: SqlPool,
  requestId: number
): Promise<{ field: NonNullable<Awaited<ReturnType<typeof findOrionSignatureField>>>; bag: OrionSignatureBagBag } | null> {
  const field = await findOrionSignatureField(pool, requestId);
  if (!field) return null;
  return { field, bag: parseOrionSignatureBagBag(field.value_text) };
}

/** Carga el bag; si el proceso no tiene campo orion_signature, lo crea. */
export async function loadOrionFormBagEnsured(
  pool: SqlPool,
  requestId: number
): Promise<{
  field: { id_form_field: number; value_text: string | null; rfv_id: number | null };
  bag: OrionSignatureBagBag;
}> {
  const field = await ensureOrionSignatureFieldForRequest(pool, requestId);
  return { field, bag: parseOrionSignatureBagBag(field.value_text) };
}

export async function ensureOrionDocumentForRequest(
  pool: SqlPool,
  params: {
    requestId: number;
    createdByEmail: string;
    title?: string;
    pdfBase64?: string;
    refresh?: boolean;
    fileId?: string | null;
    fileName?: string | null;
    originalFileUrl?: string | null;
    /** PDF corregido: crea subversión (nuevo documento Orion) en vez de reutilizar el actual. */
    newVersion?: boolean;
    /** Motivo de la nueva subversión (se registra en la hoja de vida). */
    versionReason?: string | null;
    actorName?: string | null;
  }
): Promise<{
  state: OrionSignatureState;
  bag: OrionSignatureBagBag;
  formFieldId: number;
  created: boolean;
  fileId: string;
  newVersion: boolean;
}> {
  const ctx = await getRequestOrionContext(pool, params.requestId);
  if (!ctx) {
    throw Object.assign(new Error('Solicitud no encontrada'), { status: 404 });
  }

  const field = await ensureOrionSignatureFieldForRequest(pool, params.requestId);

  let bag = parseOrionSignatureBagBag(field.value_text);
  const requestedFileId = String(params.fileId || '').trim();
  const fileId = requestedFileId || ORION_LEGACY_FILE_ID;

  if (requestedFileId && requestedFileId !== ORION_LEGACY_FILE_ID) {
    bag = adoptLegacyOrionDocument(bag, requestedFileId, params.fileName);
  }

  const current = getOrionDocumentFromBag(bag, fileId);
  // Solo ver = solo OneDrive SynerLink. Orion únicamente con “Para firmar”.
  if (!current.orionDocumentId && resolveOrionSignatureIntent(current) !== 'sign') {
    throw Object.assign(
      new Error(
        'Este PDF está en “Solo ver”. Márquelo como “Para firmar” en Archivos adjuntos y luego use Preparar documento.'
      ),
      { status: 422 }
    );
  }

  // PDF nuevo sobre un documento ya creado en Orion = subversión (v1.0 → v1.1).
  // El documento anterior queda en Orion como traza de la hoja de vida.
  const replacingPdf = Boolean(
    params.newVersion && params.pdfBase64 && current.orionDocumentId
  );
  const currentVersionLabel = resolveOrionVersionLabel(current.versionLabel);
  const versionLabel = replacingPdf
    ? nextOrionSubversionLabel(currentVersionLabel)
    : currentVersionLabel;
  const refFileId = fileId === ORION_LEGACY_FILE_ID ? null : fileId;
  const externalRef = replacingPdf
    ? buildOrionExternalRef(params.requestId, refFileId, versionLabel)
    : current.externalRef || buildOrionExternalRef(params.requestId, refFileId, versionLabel);

  if (current.orionDocumentId && current.embedUrl && !params.refresh && !params.pdfBase64) {
    const state = { ...current, fileId, fileName: params.fileName ?? current.fileName };
    return { state, bag, formFieldId: field.id_form_field, created: false, fileId, newVersion: false };
  }

  let doc: OrionDocumentResponse | null = null;
  let created = false;

  if (!replacingPdf && current.orionDocumentId && (params.refresh || !current.embedUrl)) {
    const live = await getOrionDocument(current.orionDocumentId);
    if (live.ok && live.data) {
      doc = live.data;
    }
  }

  if (!doc) {
    const byRef = await getOrionDocumentByRef(externalRef);
    if (byRef.ok && byRef.data?.orionDocumentId) {
      doc = byRef.data;
    } else if (byRef.status !== 404) {
      throw Object.assign(new Error(byRef.error || 'Error consultando Orion'), {
        status: byRef.status >= 500 ? 503 : 502,
      });
    }
  }

  if (!doc) {
    const tenantId = resolveOrionTenantId(ctx.id_company);
    if (!tenantId) {
      throw Object.assign(
        new Error(
          `Empresa ${brandName()} id_company=${ctx.id_company} (${ctx.company_name || 'sin nombre'}) no está mapeada a un tenant Orion. Configure ORION_TENANT_MAP (p. ej. {"1":"gss"}).`
        ),
        { status: 422 }
      );
    }
    const createdByEmail =
      params.createdByEmail?.trim() ||
      ctx.requester_email?.trim() ||
      getOrionDefaultCreatedByEmail() ||
      '';
    if (!createdByEmail) {
      throw Object.assign(
        new Error(
          'No hay createdByEmail. Configure ORION_DEFAULT_CREATED_BY_EMAIL o use un solicitante con correo en Orion.'
        ),
        { status: 422 }
      );
    }

    let pdfBase64 = params.pdfBase64;
    let resolvedOriginalUrl = replacingPdf
      ? null
      : params.originalFileUrl ?? current.originalFileUrl ?? null;
    if (replacingPdf && pdfBase64 && fileId !== ORION_LEGACY_FILE_ID) {
      await replaceSynerlinkAttachmentContent(fileId, pdfBase64);
    }
    if (!pdfBase64 && fileId !== ORION_LEGACY_FILE_ID) {
      const resolved = await resolveOriginalPdfBase64({
        fileId,
        originalFileUrl: resolvedOriginalUrl,
        versions: current.versions,
      });
      if (resolved.base64) {
        pdfBase64 = resolved.base64;
        if (resolved.sourceUrl) resolvedOriginalUrl = resolved.sourceUrl;
      }
    }

    const fileName = params.fileName ?? current.fileName ?? undefined;
    // La validación jurídica puede haber reemplazado el documento Orion antes de
    // recrearlo (orionDocumentId ya vacío): el anterior queda en supersededDocuments.
    const superseded = current.supersededDocuments ?? [];
    const lastSuperseded = superseded[superseded.length - 1]?.orionDocumentId;
    const previousOrionDocumentId = replacingPdf
      ? String(current.orionDocumentId)
      : !current.orionDocumentId && lastSuperseded
        ? String(lastSuperseded)
        : undefined;
    const provenance = {
      companyName: ctx.company_name ?? undefined,
      categoryName: ctx.category ?? undefined,
      processName: ctx.process ?? undefined,
      departmentName: ctx.department_name ?? undefined,
      fileId: refFileId ?? undefined,
      fileName,
      versionLabel,
      previousOrionDocumentId,
    };

    const createRes = await createOrionDocument({
      externalRef,
      synerlinkRequestId: params.requestId,
      synerlinkCompanyId: ctx.id_company,
      ...(ctx.id_category_request ? { synerlinkCategoryId: ctx.id_category_request } : {}),
      ...(ctx.id_process_category ? { synerlinkProcessId: ctx.id_process_category } : {}),
      tenantId,
      title:
        params.title ||
        params.fileName ||
        ctx.subject_request ||
        `Solicitud #${params.requestId}`,
      createdByEmail,
      pdfBase64,
      ...provenance,
      metadata: {
        source: 'synerlink',
        synerlinkRequestId: params.requestId,
        synerlinkCompanyId: ctx.id_company,
        createdByEmail,
        ...provenance,
      },
    });

    if (!createRes.ok || !createRes.data) {
      console.warn(
        '[orion] crear documento falló',
        getOrionConfig().apiBaseUrl,
        createRes.status,
        createRes.error
      );
      const tenantMissing = /tenant no existe|SYNERLINK_TENANT_MAP apunta/i.test(
        String(createRes.error || '')
      );
      const creatorInOtherTenant = /UX_users_email_active/i.test(String(createRes.error || ''));
      const message = tenantMissing
        ? `La empresa "${ctx.company_name || ctx.id_company}" no existe en Orion (slug "${tenantId}"). Ejecute la sincronización de empresas con Orion; el documento no se asigna a otra empresa por defecto.`
        : creatorInOtherTenant
          ? `${brandText('GSS Firma')} (Orion) no reconoce a ${createdByEmail} en la empresa "${ctx.company_name || ctx.id_company}" (slug "${tenantId}"): el usuario ya existe en Orion en otra empresa y Orion intenta crearlo de nuevo. Debe corregirse en Orion.`
          : createRes.error || 'No se pudo crear el documento en Orion';
      throw Object.assign(new Error(message), {
        status: tenantMissing ? 422 : createRes.status >= 500 ? 503 : 502,
      });
    }
    doc = createRes.data;
    created = createRes.status === 201;

    // El PDF canónico de firma vive en Orion; la copia SynerLink se mantiene hasta
    // "Enviar a firma" para que Preparar (ubicaciones) pueda previsualizar el adjunto.
    const orionOriginalUrl =
      resolvedOriginalUrl ||
      buildOrionSignedFileApiUrl(String(doc.orionDocumentId));

    const base = replacingPdf
      ? buildNextVersionBaseState(current, {
          versionLabel,
          previousVersionLabel: currentVersionLabel,
          reason: params.versionReason ?? null,
        })
      : { ...current, versionLabel };
    const mapped = mapOrionResponseToState(externalRef, doc, fileId, fileName ?? null);
    const state = applyOrionVersionHistory({
      previous: base,
      next: mergeOrionSignatureState(base, {
        ...mapped,
        signers: mapped.signers?.length ? mapped.signers : undefined,
        signatureFields: replacingPdf
          ? (base.signatureFields ?? []).map((f) => ({
              ...f,
              documentId: String(doc!.orionDocumentId),
            }))
          : mapped.signatureFields,
        originalFileUrl: orionOriginalUrl,
        signatureIntent: 'sign',
      }),
      previousSigners: base.signers,
      originalUrl: orionOriginalUrl,
    });
    const finalState = ensureOriginalOrionVersion(state, orionOriginalUrl);
    bag = setOrionDocumentInBag(bag, fileId, finalState);
    await upsertOrionFormBag(pool, params.requestId, field.id_form_field, bag);

    // Subversión o documento recreado tras validación: Orion llega sin firmantes/ubicaciones.
    const bagHasPreparation =
      (finalState.signers?.length ?? 0) > 0 || (finalState.signatureFields?.length ?? 0) > 0;
    if (replacingPdf || (bagHasPreparation && !(mapped.signers?.length ?? 0))) {
      await carryPreparationToNewOrionVersion(finalState);
    }

    void replayPendingOrionDocumentEvents(pool, {
      requestId: params.requestId,
      fileId,
      orionDocumentId: String(doc.orionDocumentId),
    });

    fireAndForgetOrionDocumentEvent(pool, {
      requestId: params.requestId,
      fileId,
      orionDocumentId: String(doc.orionDocumentId),
      versionLabel,
      eventType: replacingPdf ? 'NUEVA_SUBVERSION' : 'DOCUMENTO_CARGADO',
      actorEmail: createdByEmail,
      actorName: params.actorName ?? null,
      detail: replacingPdf
        ? `${currentVersionLabel} → ${versionLabel}${params.versionReason ? ` · ${params.versionReason}` : ''}`
        : [ctx.company_name, ctx.category, ctx.process, ctx.department_name]
            .filter(Boolean)
            .join(' · ') || null,
    });

    return {
      state: finalState,
      bag,
      formFieldId: field.id_form_field,
      created,
      fileId,
      newVersion: replacingPdf,
    };
  }

  // Documento ya existente en Orion (incluye reintento de una subversión ya creada).
  const existingBase: OrionSignatureState = replacingPdf
    ? buildNextVersionBaseState(current, {
        versionLabel,
        previousVersionLabel: currentVersionLabel,
        reason: params.versionReason ?? null,
      })
    : { ...current, versionLabel };
  const state = applyOrionVersionHistory({
    previous: existingBase,
    next: mergeOrionSignatureState(existingBase, {
      ...mapOrionResponseToState(externalRef, doc, fileId, params.fileName ?? current.fileName),
      originalFileUrl:
        params.originalFileUrl ??
        current.originalFileUrl ??
        null,
      // Siempre "sign" al tocar el doc en Orion: evita residual "view" que bloquea Firmar
      signatureIntent: 'sign',
    }),
    previousSigners: existingBase.signers,
    originalUrl: params.originalFileUrl ?? current.originalFileUrl ?? null,
  });
  const finalState = ensureOriginalOrionVersion(state, params.originalFileUrl);
  bag = setOrionDocumentInBag(bag, fileId, finalState);
  await upsertOrionFormBag(pool, params.requestId, field.id_form_field, bag);

  return {
    state: finalState,
    bag,
    formFieldId: field.id_form_field,
    created,
    fileId,
    newVersion: replacingPdf,
  };
}

/**
 * Estado base de una subversión: conserva firmantes/ubicaciones (reinicia sus
 * firmas) y deja el documento anterior en supersededDocuments.
 */
export function buildNextVersionBaseState(
  current: OrionSignatureState,
  opts: { versionLabel: string; previousVersionLabel: string; reason: string | null }
): OrionSignatureState {
  const now = new Date().toISOString();
  const superseded = [...(current.supersededDocuments ?? [])];
  if (current.orionDocumentId) {
    superseded.push({
      orionDocumentId: String(current.orionDocumentId),
      externalRef: current.externalRef ?? null,
      versionLabel: opts.previousVersionLabel,
      supersededAt: now,
      reason: opts.reason,
    });
  }
  return {
    ...current,
    versionLabel: opts.versionLabel,
    supersededDocuments: superseded,
    status: 'BORRADOR',
    embedUrl: null,
    originalFileUrl: null,
    signedFileUrl: null,
    signedAt: null,
    auditSummary: null,
    returnReason: null,
    returnedBy: null,
    signerInvites: [],
    versions: [],
    signers: (current.signers ?? []).map((s) => ({
      ...s,
      status: 'PENDIENTE',
      signedAt: null,
      signUrl: null,
      turnStartedAt: null,
      expiresAt: null,
      extensionRequestedAt: null,
    })),
    review: resetReviewForNewVersion(current.review, opts.versionLabel),
    // Datos y sellos posteriores a la firma eran del PDF anterior (otras posiciones).
    annotations: [],
    annotatedCopies: [],
  };
}

/** Reemplaza el adjunto SynerLink (mismo item OneDrive) con el PDF corregido. */
export async function replaceSynerlinkAttachmentContent(
  fileId: string,
  pdfBase64: string
): Promise<boolean> {
  try {
    const token = await getMicrosoftToken();
    if (!token) return false;
    await replaceOneDriveItemContent(token, fileId, Buffer.from(pdfBase64, 'base64'), 'application/pdf');
    return true;
  } catch (err) {
    console.warn('[orion] No se pudo reemplazar el adjunto OneDrive con la subversión:', err);
    return false;
  }
}

/** Replica firmantes y ubicaciones de la versión anterior en el nuevo documento Orion. */
async function carryPreparationToNewOrionVersion(state: OrionSignatureState): Promise<void> {
  const orionDocumentId = String(state.orionDocumentId || '').trim();
  if (!orionDocumentId) return;
  const signers = (state.signers ?? []).filter((s) => String(s.email || '').trim());
  try {
    if (signers.length > 0) {
      await assignOrionSigners(orionDocumentId, {
        mode: 'sequential',
        signers: signers.map((s, index) => ({
          email: String(s.email).trim().toLowerCase(),
          name: s.name ?? undefined,
          order: Number(s.order) || index + 1,
          type: s.type === 'external' ? 'external' : 'internal',
          cardCode: s.cardCode ?? undefined,
          notifyByEmail: false,
          requireFingerprint: s.requireFingerprint === true,
        })),
      });
    }
    if ((state.signatureFields?.length ?? 0) > 0) {
      const byOrder: Record<string, boolean> = {};
      for (const s of signers) {
        const order = Number(s.order);
        if (Number.isFinite(order) && order > 0) byOrder[String(order)] = s.requireFingerprint === true;
      }
      await saveOrionSignatureFields({
        orionDocumentId,
        signatureFields: toOrionSignatureFields(state.signatureFields ?? []),
        signerRequireFingerprintByOrder: byOrder,
      });
    }
  } catch (err) {
    console.warn('[orion] No se pudo copiar la preparación a la nueva subversión:', err);
  }
}

export async function insertRequestNote(
  pool: SqlPool,
  requestId: number,
  note: string,
  createdBy: string
): Promise<void> {
  await pool
    .request()
    .input('id_request', sql.Int, requestId)
    .input('note', sql.NVarChar(sql.MAX), note)
    .input('created_by', sql.NVarChar(255), createdBy)
    .query(`
      INSERT INTO notes (id_request, note, created_by, creation_date)
      VALUES (@id_request, @note, @created_by, GETDATE())
    `);
}

function resolveWebhookFileId(
  bag: OrionSignatureBagBag,
  patch: OrionSignatureState,
  explicitFileId?: string | null
): string {
  const explicit = String(explicitFileId || '').trim();
  if (explicit) return explicit;

  const byId = findOrionDocumentByOrionId(bag, patch.orionDocumentId);
  if (byId) return byId.fileId;

  const byRef = findOrionDocumentByExternalRef(bag, patch.externalRef);
  if (byRef) return byRef.fileId;

  const fromRef = parseFileIdFromExternalRef(patch.externalRef);
  if (fromRef) return fromRef;

  if (bag.documents[ORION_LEGACY_FILE_ID]) return ORION_LEGACY_FILE_ID;

  const first = Object.keys(bag.documents)[0];
  return first || ORION_LEGACY_FILE_ID;
}

export async function applyOrionWebhookToRequest(
  pool: SqlPool,
  params: {
    requestId: number;
    patch: OrionSignatureState;
    status: string;
    auditSummary?: string | null;
    noteAuthorUserId: string | null;
    fileId?: string | null;
    /** Bag ya cargado en memoria (evita re-leer el campo). */
    bag?: OrionSignatureBagBag;
    fieldId?: number;
  }
): Promise<{
  tasksUpdated: number;
  requestClosed: boolean;
  signerTasksClosed: number;
  signerTasksOpened: number;
  currentSignerEmail: string | null;
  fileId: string;
  bag: OrionSignatureBagBag;
  state: OrionSignatureState;
}> {
  let fieldId = params.fieldId;
  let bag = params.bag;
  if (!bag || !fieldId) {
    const field = await findOrionSignatureField(pool, params.requestId);
    if (!field) {
      throw Object.assign(new Error('Campo orion_signature no encontrado para la solicitud'), {
        status: 404,
      });
    }
    fieldId = field.id_form_field;
    bag = bag ?? parseOrionSignatureBagBag(field.value_text);
  }

  const ctx = await getRequestOrionContext(pool, params.requestId);
  const fileId = resolveWebhookFileId(bag, params.patch, params.fileId);
  const current = getOrionDocumentFromBag(bag, fileId);
  const incomingDocId = String(params.patch.orionDocumentId || '').trim();
  const isSupersededVersion =
    Boolean(incomingDocId) &&
    incomingDocId !== String(current.orionDocumentId || '') &&
    (current.supersededDocuments ?? []).some((d) => String(d.orionDocumentId) === incomingDocId);
  const isDeletedDocument =
    !bag.documents[fileId] &&
    isOrionDocumentDeleted(bag, { fileId, orionDocumentId: incomingDocId });
  if (isSupersededVersion || isDeletedDocument) {
    // Webhook tardío de una versión anterior (p. ej. DEVUELTO de v1.0 cuando ya existe v1.1):
    // su hoja de vida la guarda Orion; no debe pisar la versión vigente.
    return {
      tasksUpdated: 0,
      requestClosed: false,
      signerTasksClosed: 0,
      signerTasksOpened: 0,
      currentSignerEmail: null,
      fileId,
      bag,
      state: current,
    };
  }
  const previousSigners = current.signers;
  let state = mergeOrionSignatureState(current, {
    ...params.patch,
    fileId,
    fileName: params.patch.fileName ?? current.fileName,
  });
  state = applyOrionVersionHistory({
    previous: current,
    next: state,
    previousSigners,
    originalUrl: current.originalFileUrl ?? null,
  });
  const statusUpper = String(params.status).toUpperCase();
  const statusChanged = String(current.status || '').toUpperCase() !== statusUpper;
  if (statusUpper === 'DEVUELTO' && statusChanged && state.review) {
    // Devolución del firmante en un flujo con validadores: vuelve a corrección y,
    // al subir el PDF corregido, arranca una ronda nueva de validación.
    state = {
      ...state,
      review: markReviewReturned(state.review, {
        reason: state.returnReason ?? params.patch.returnReason ?? null,
        returnedBy: state.returnedBy ?? params.patch.returnedBy ?? null,
      }),
    };
  }
  bag = setOrionDocumentInBag(bag, fileId, ensureOriginalOrionVersion(state, current.originalFileUrl));
  await upsertOrionFormBag(pool, params.requestId, fieldId, bag);

  logWebhookLifecycleEvents(pool, {
    requestId: params.requestId,
    fileId,
    state,
    previousSigners,
    statusUpper,
    statusChanged,
  });

  let tasksUpdated = 0;
  let requestClosed = false;

  // Auth Kronos del siguiente firmante SOLO al avanzar de turno (alguien acaba de firmar).
  // Antes se abría en cada sync EN_PROCESO y, como findExisting ignoraba status=2,
  // recreaba PENDIENTE → bucle Autorizaciones ↔ Firmar.
  const turnAdvanced = newlyCompletedSigners(previousSigners, state.signers).length > 0;

  // Un webhook repetido sin cambio de estado ni de turno no reabre la tarea que el usuario cerró.
  const syncResult = await syncOrionSignerTasks(pool, {
    requestId: params.requestId,
    state,
    previousSigners,
    subject: ctx?.subject_request ?? null,
    documentStatus: statusUpper,
    fileId,
    fileName: state.fileName,
    allowOpen: statusChanged || turnAdvanced,
  });

  tasksUpdated += syncResult.tasksClosed + syncResult.tasksOpened;
  if (
    turnAdvanced &&
    statusUpper !== 'RECHAZADO' &&
    statusUpper !== 'BORRADOR' &&
    statusUpper !== 'DEVUELTO' &&
    statusUpper !== 'FIRMADO'
  ) {
    try {
      const authNext = await openNextOrionSignerAuthorization(pool, {
        requestId: params.requestId,
        fileId,
        fileName: state.fileName,
        signers: state.signers,
        subject: ctx?.subject_request ?? null,
      });
      if (authNext.errors.length) {
        console.warn('[orion/applyWebhook] Auth siguiente firmante:', authNext.errors);
      }
    } catch (err) {
      console.warn('[orion/applyWebhook] No se pudo crear auth del siguiente firmante:', err);
    }
  }

  const resolution =
    params.auditSummary ||
    (statusUpper === 'FIRMADO'
      ? `Documento firmado vía ${brandText('GSS Firma')} (Orion)${state.fileName ? `: ${state.fileName}` : ''}.`
      : statusUpper === 'RECHAZADO'
        ? `Documento rechazado vía ${brandText('GSS Firma')} (Orion)${state.fileName ? `: ${state.fileName}` : ''}.`
        : statusUpper === 'DEVUELTO'
          ? `Documento devuelto para corrección (Orion)${state.fileName ? `: ${state.fileName}` : ''}.`
          : 'Actualización de firma digital (Orion).');

  const allRejected = anyOrionDocumentRejected(bag) && statusUpper === 'RECHAZADO';
  // Cuentan todos los documentos preparados, también en borrador; solo se omiten los adjuntos
  // que nunca se prepararon para firma (2026-11-12).
  const allSigned = allPreparedOrionDocumentsSigned(bag) && allSignersCompleted(state.signers);

  if (allRejected || (statusUpper === 'RECHAZADO' && Object.keys(bag.documents).length <= 1)) {
    // Rechazo: cierra turnos de firma de ese flujo; NO finaliza la solicitud.
    tasksUpdated += await cancelOpenSignerTasks(
      pool,
      params.requestId,
      brandText('Documento rechazado en GSS Firma (Orion).')
    );
  } else if (statusUpper === 'DEVUELTO') {
    // Devolución: cancela turnos de firma, NO cierra la solicitud (coordinador corrige y reenvía).
    tasksUpdated += await cancelOpenSignerTasks(
      pool,
      params.requestId,
      `Documento devuelto para corrección${state.fileName ? `: ${state.fileName}` : ''}.`,
      fileId
    );
  } else if (statusUpper === 'FIRMADO' && allSigned) {
    // Firmas completas: se cierran solas las tareas de firma (siempre, para todos) y el workflow
    // avanza a la siguiente tarea. La solicitud NUNCA se cierra aquí: pueden quedar otras
    // tareas o más PDFs por firmar. Un webhook repetido (sin cambio de estado ni de turno) no
    // vuelve a tocar nada.
    const template = await findOrionSignatureTaskTemplate(pool, params.requestId);
    if (statusChanged || turnAdvanced) {
      try {
        tasksUpdated += await resolveSignatureTasksOnSigned(pool, {
          requestId: params.requestId,
          templateTaskId: template && isSignatureTaskName(template.task) ? template.id : null,
          executorUserId: ctx?.id_requester ?? null,
        });
      } catch (err) {
        console.warn('[orion/applyWebhook] Cierre automático (tareas de firma):', err);
      }
    }
    if (template) {
      await advanceSequentialTask(pool, {
        id_request_general: params.requestId,
        id_task: template.id,
        id_process_category: template.id_process_category,
        display_order: template.display_order,
        subject_request: ctx?.subject_request ?? null,
      });
    }

    // Marca de agua DOCUMENTO VALIDADO → nueva versión final en OneDrive.
    try {
      const withWm = await ensureValidatedWatermarkVersion({
        requestId: params.requestId,
        state,
      });
      if (withWm !== state && (withWm.versions?.length ?? 0) !== (state.versions?.length ?? 0)) {
        state = withWm;
        bag = setOrionDocumentInBag(bag, fileId, state);
        await upsertOrionFormBag(pool, params.requestId, fieldId, bag);
      }
    } catch (err) {
      console.warn('[orion/applyWebhook] Watermark DOCUMENTO VALIDADO:', err);
    }

    // Todo lo enviado quedó firmado: si la solicitud ya no tiene otras tareas abiertas, se cierra
    // como Resuelta (2026-11-12). Solo cuando cambió algo (un webhook repetido no reabre/recierra),
    // y después de la marca de agua para que el aviso al solicitante llegue con el PDF final.
    if (statusChanged || turnAdvanced) {
      try {
        requestClosed = await closeRequestWhenAllSigned(pool, {
          requestId: params.requestId,
          closedByUserId: ctx?.id_requester ?? null,
        });
      } catch (err) {
        console.warn('[orion/applyWebhook] Cierre automático (solicitud):', err);
      }
    }
  }

  if (params.noteAuthorUserId) {
    const completed = newlyCompletedSigners(previousSigners, state.signers);
    const totalSigners = orderedSigners(state.signers).length;
    if (completed.length > 0 && statusUpper !== 'RECHAZADO' && statusUpper !== 'DEVUELTO') {
      for (const signer of completed) {
        const order = Number(signer.order);
        const position =
          Number.isFinite(order) && order > 0
            ? order
            : orderedSigners(state.signers).findIndex(
                (s) =>
                  String(s.email || '').trim().toLowerCase() ===
                  String(signer.email || '').trim().toLowerCase()
              ) + 1;
        const positionLabel =
          totalSigners > 0 && position > 0 ? `firmante ${position}/${totalSigners}` : 'firmante';
        // Progreso de firma: campana/push; no ensuciar historial de interacciones.
        fireAndForgetNotification(
          notifyOrionSignatureProgress({
            requestId: params.requestId,
            subject: ctx?.subject_request ?? null,
            fileName: state.fileName || null,
            fileId: state.fileId || fileId || null,
            event: 'signer_completed',
            signerLabel: signer.name || signer.email || null,
            positionLabel,
            excludeEmail: signer.email || null,
          })
        );
      }
      if (statusUpper === 'FIRMADO' && allSigned) {
        fireAndForgetNotification(
          notifyOrionSignatureProgress({
            requestId: params.requestId,
            subject: ctx?.subject_request ?? null,
            fileName: state.fileName || null,
            fileId: state.fileId || fileId || null,
            event: 'all_signed',
          })
        );
      } else if (syncResult.currentSignerEmail) {
        fireAndForgetNotification(
          notifyOrionSignatureProgress({
            requestId: params.requestId,
            subject: ctx?.subject_request ?? null,
            fileName: state.fileName || null,
            fileId: state.fileId || fileId || null,
            event: 'turn',
            nextSignerEmail: syncResult.currentSignerEmail,
            excludeEmail: syncResult.currentSignerEmail,
          })
        );
      }
    } else if (statusUpper === 'FIRMADO' && allSigned) {
      fireAndForgetNotification(
        notifyOrionSignatureProgress({
          requestId: params.requestId,
          subject: ctx?.subject_request ?? null,
          fileName: state.fileName || null,
          fileId: state.fileId || fileId || null,
          event: 'all_signed',
        })
      );
    } else if (statusUpper === 'RECHAZADO') {
      fireAndForgetNotification(
        notifyOrionSignatureProgress({
          requestId: params.requestId,
          subject: ctx?.subject_request ?? null,
          fileName: state.fileName || null,
          fileId: state.fileId || fileId || null,
          event: 'rejected',
        })
      );
    } else if (statusUpper === 'DEVUELTO') {
      fireAndForgetNotification(
        notifyOrionSignatureProgress({
          requestId: params.requestId,
          subject: ctx?.subject_request ?? null,
          fileName: state.fileName || null,
          fileId: state.fileId || fileId || null,
          event: 'returned',
        })
      );
    } else if (statusUpper === 'EN_PROCESO' && syncResult.tasksOpened > 0) {
      fireAndForgetNotification(
        notifyOrionSignatureProgress({
          requestId: params.requestId,
          subject: ctx?.subject_request ?? null,
          fileName: state.fileName || null,
          fileId: state.fileId || fileId || null,
          event: 'turn',
          nextSignerEmail: syncResult.currentSignerEmail,
          excludeEmail: syncResult.currentSignerEmail,
        })
      );
    }
  } else {
    // Webhook Orion sin autor de nota: igual notificar progreso al solicitante.
    const completed = newlyCompletedSigners(previousSigners, state.signers);
    const totalSigners = orderedSigners(state.signers).length;
    if (completed.length > 0 && statusUpper !== 'RECHAZADO' && statusUpper !== 'DEVUELTO') {
      for (const signer of completed) {
        const order = Number(signer.order);
        const position =
          Number.isFinite(order) && order > 0
            ? order
            : orderedSigners(state.signers).findIndex(
                (s) =>
                  String(s.email || '').trim().toLowerCase() ===
                  String(signer.email || '').trim().toLowerCase()
              ) + 1;
        const positionLabel =
          totalSigners > 0 && position > 0 ? `firmante ${position}/${totalSigners}` : 'firmante';
        fireAndForgetNotification(
          notifyOrionSignatureProgress({
            requestId: params.requestId,
            subject: ctx?.subject_request ?? null,
            fileName: state.fileName || null,
            fileId: state.fileId || fileId || null,
            event: 'signer_completed',
            signerLabel: signer.name || signer.email || null,
            positionLabel,
            excludeEmail: signer.email || null,
          })
        );
      }
      if (statusUpper === 'FIRMADO' && allSigned) {
        fireAndForgetNotification(
          notifyOrionSignatureProgress({
            requestId: params.requestId,
            subject: ctx?.subject_request ?? null,
            fileName: state.fileName || null,
            fileId: state.fileId || fileId || null,
            event: 'all_signed',
          })
        );
      } else if (syncResult.currentSignerEmail) {
        fireAndForgetNotification(
          notifyOrionSignatureProgress({
            requestId: params.requestId,
            subject: ctx?.subject_request ?? null,
            fileName: state.fileName || null,
            fileId: state.fileId || fileId || null,
            event: 'turn',
            nextSignerEmail: syncResult.currentSignerEmail,
            excludeEmail: syncResult.currentSignerEmail,
          })
        );
      }
    } else if (statusUpper === 'FIRMADO' && allSigned) {
      fireAndForgetNotification(
        notifyOrionSignatureProgress({
          requestId: params.requestId,
          subject: ctx?.subject_request ?? null,
          fileName: state.fileName || null,
          fileId: state.fileId || fileId || null,
          event: 'all_signed',
        })
      );
    } else if (statusUpper === 'RECHAZADO') {
      fireAndForgetNotification(
        notifyOrionSignatureProgress({
          requestId: params.requestId,
          subject: ctx?.subject_request ?? null,
          fileName: state.fileName || null,
          fileId: state.fileId || fileId || null,
          event: 'rejected',
        })
      );
    } else if (statusUpper === 'DEVUELTO') {
      fireAndForgetNotification(
        notifyOrionSignatureProgress({
          requestId: params.requestId,
          subject: ctx?.subject_request ?? null,
          fileName: state.fileName || null,
          fileId: state.fileId || fileId || null,
          event: 'returned',
        })
      );
    }
  }

  return {
    tasksUpdated,
    requestClosed,
    signerTasksClosed: syncResult.tasksClosed,
    signerTasksOpened: syncResult.tasksOpened,
    currentSignerEmail: syncResult.currentSignerEmail,
    fileId,
    bag,
    state,
  };
}

function logWebhookLifecycleEvents(
  pool: SqlPool,
  params: {
    requestId: number;
    fileId: string;
    state: OrionSignatureState;
    previousSigners: OrionSignatureState['signers'];
    statusUpper: string;
    statusChanged: boolean;
  }
): void {
  const { state } = params;
  const base = {
    requestId: params.requestId,
    fileId: params.fileId,
    orionDocumentId: state.orionDocumentId ?? null,
    versionLabel: resolveOrionVersionLabel(state.versionLabel),
  };
  for (const signer of newlyCompletedSigners(params.previousSigners, state.signers)) {
    fireAndForgetOrionDocumentEvent(pool, {
      ...base,
      eventType: 'FIRMA_REGISTRADA',
      actorEmail: signer.email ?? null,
      actorName: signer.name ?? null,
      detail: signer.order ? `Firmante ${signer.order}` : null,
    });
  }
  if (!params.statusChanged) return;
  if (params.statusUpper === 'FIRMADO') {
    fireAndForgetOrionDocumentEvent(pool, { ...base, eventType: 'FIRMADO' });
  } else if (params.statusUpper === 'RECHAZADO') {
    fireAndForgetOrionDocumentEvent(pool, {
      ...base,
      eventType: 'RECHAZADO',
      detail: state.auditSummary ?? null,
    });
  } else if (params.statusUpper === 'DEVUELTO') {
    fireAndForgetOrionDocumentEvent(pool, {
      ...base,
      eventType: 'DEVUELTO_POR_FIRMANTE',
      actorEmail: state.returnedBy ?? null,
      detail: state.returnReason ?? null,
    });
  }
}

/** Sincroniza estado desde Orion GET y persiste en request_form_value (por fileId). */
export async function syncOrionDocumentState(
  pool: SqlPool,
  requestId: number,
  fileId?: string | null,
  options?: {
    /** Regenerar PDF acumulado en Orion (lento; solo cuando haga falta). */
    rebuildSigned?: boolean;
    /** Solo docs en flujo activo (omite FIRMADO/RECHAZADO/BORRADOR). */
    activeOnly?: boolean;
  }
): Promise<{ state: OrionSignatureState; bag: OrionSignatureBagBag; fileId: string } | null> {
  const rebuildSigned = Boolean(options?.rebuildSigned);
  const loaded = await loadOrionFormBag(pool, requestId);
  if (!loaded) return null;

  let { bag } = loaded;
  const bagBefore = serializeOrionSignatureBagBag(bag);
  const requested = String(fileId || '').trim();

  let targets = requested
    ? [requested]
    : Object.keys(bag.documents).length > 0
      ? Object.keys(bag.documents)
      : [];

  if (options?.activeOnly && !requested) {
    targets = targets.filter((fid) => {
      const st = String(getOrionDocumentFromBag(bag, fid).status || '').toUpperCase();
      return st === 'PENDIENTE_FIRMA' || st === 'EN_PROCESO' || st === 'DEVUELTO';
    });
  }

  if (targets.length === 0) {
    return {
      state: {},
      bag,
      fileId: ORION_LEGACY_FILE_ID,
    };
  }

  const withOrionId = targets.filter((fid) => Boolean(getOrionDocumentFromBag(bag, fid).orionDocumentId));

  // Soft multi-doc: GETs Orion en paralelo (límite pequeño).
  const CONCURRENCY = 4;
  const liveByFile = new Map<
    string,
    { ok: boolean; data: OrionDocumentResponse | null; error?: string }
  >();
  for (let i = 0; i < withOrionId.length; i += CONCURRENCY) {
    const chunk = withOrionId.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      chunk.map(async (fid) => {
        const current = getOrionDocumentFromBag(bag, fid);
        const live = await getOrionDocument(String(current.orionDocumentId));
        return [fid, live] as const;
      })
    );
    for (const [fid, live] of results) {
      liveByFile.set(fid, live);
    }
  }

  for (const fid of targets) {
    const current = getOrionDocumentFromBag(bag, fid);
    if (!current.orionDocumentId) continue;

    const live = liveByFile.get(fid);
    if (!live?.ok || !live.data) continue;

    const externalRef =
      current.externalRef ||
      buildOrionExternalRef(requestId, fid === ORION_LEGACY_FILE_ID ? null : fid);
    let state = mergeOrionSignatureState(
      current,
      mapOrionResponseToState(externalRef, live.data, fid, current.fileName)
    );
    state = preserveOrionFingerprintPrefs(current, state);

    // Solo normalizar slots con evidencia de firma (signedAt / status).
    // Si ya hay firmas pero el status quedó en BORRADOR (firma por URL / webhook
    // atrasado), subir a EN_PROCESO o FIRMADO.
    const liveStatus = String(state.status || '').toUpperCase();
    if ((state.signers?.length ?? 0) > 0) {
      const normalized = (state.signers ?? []).map((s) => {
        if (isSignerCompleted(s.status) || !s.signedAt) return s;
        return { ...s, status: 'FIRMADO' as const };
      });
      const changed = normalized.some((s, i) => s !== state.signers![i]);
      const anyDone = normalized.some((s) => isSignerCompleted(s.status));
      const allDone = allSignersCompleted(normalized);
      let nextStatus = liveStatus || String(state.status || '').toUpperCase();
      if (allDone) {
        nextStatus = 'FIRMADO';
      } else if (
        anyDone &&
        (!nextStatus || nextStatus === 'BORRADOR' || nextStatus === 'DEVUELTO')
      ) {
        nextStatus = 'EN_PROCESO';
      }
      if (changed || anyDone || allDone || nextStatus !== liveStatus) {
        state = {
          ...state,
          signers: normalized,
          status: nextStatus || state.status || 'EN_PROCESO',
        };
      }
    }

    const signedCount = (state.signers ?? []).filter((s) => isSignerCompleted(s.status)).length;
    // Documentos ya firmados: regenera PDF acumulado en Orion (corrige solo-1.ª-firma).
    // Costoso (OneDrive + Orion); omitir en bootstrap/polling rutinario.
    if (rebuildSigned && signedCount > 0 && state.orionDocumentId) {
      const resolved = await resolveOriginalPdfBase64({
        fileId: fid,
        originalFileUrl: state.originalFileUrl ?? current.originalFileUrl,
        versions: state.versions ?? current.versions,
      });
      if (resolved.sourceUrl && !state.originalFileUrl) {
        state = { ...state, originalFileUrl: resolved.sourceUrl };
      }
      const rebuild = await rebuildOrionSignedPdf(String(state.orionDocumentId), {
        originalPdfBase64: resolved.base64,
      });
      if (rebuild.ok && rebuild.data) {
        state = mergeOrionSignatureState(
          state,
          mapOrionResponseToState(externalRef, rebuild.data, fid, current.fileName)
        );
      }
    }

    // Fuerza historial correcto (original → firmantes en orden → final)
    state = rebuildOrionVersionHistory(
      state,
      state.originalFileUrl ?? current.originalFileUrl ?? null,
      buildOrionSignedFileApiUrl(String(state.orionDocumentId || current.orionDocumentId))
    );

    // Legacy “huella para todos” → migra a per-signer y limpia Orion si cambió.
    const beforeFp = state;
    state = normalizeOrionFingerprintRequirements(state);
    if (state !== beforeFp && state.orionDocumentId) {
      const fieldsChanged =
        JSON.stringify(beforeFp.signatureFields ?? []) !==
        JSON.stringify(state.signatureFields ?? []);
      const prefsChanged =
        JSON.stringify(
          (beforeFp.signers ?? []).map((s) => [
            String(s.email || '').toLowerCase(),
            Boolean(s.requireFingerprint),
          ])
        ) !==
        JSON.stringify(
          (state.signers ?? []).map((s) => [
            String(s.email || '').toLowerCase(),
            Boolean(s.requireFingerprint),
          ])
        );
      if (fieldsChanged || prefsChanged || beforeFp.fingerprintPolicy !== state.fingerprintPolicy) {
        try {
          const signerRequireFingerprint: Record<string, boolean> = {};
          const signerRequireFingerprintByOrder: Record<string, boolean> = {};
          const emailCounts = new Map<string, number>();
          for (const s of state.signers ?? []) {
            const email = String(s.email || '').trim().toLowerCase();
            if (!email) continue;
            emailCounts.set(email, (emailCounts.get(email) ?? 0) + 1);
          }
          for (const s of state.signers ?? []) {
            const order = Number(s.order);
            if (Number.isFinite(order) && order > 0) {
              signerRequireFingerprintByOrder[String(order)] =
                s.requireFingerprint === true;
            }
            const email = String(s.email || '').trim().toLowerCase();
            if (!email) continue;
            if ((emailCounts.get(email) ?? 0) === 1) {
              signerRequireFingerprint[email] = s.requireFingerprint === true;
            }
          }
          await saveOrionSignatureFields({
            orionDocumentId: String(state.orionDocumentId),
            signatureFields: toOrionSignatureFields(state.signatureFields ?? []),
            signerRequireFingerprint,
            signerRequireFingerprintByOrder,
          });
        } catch (err) {
          console.warn('[orion/sync] normalize fingerprint → Orion:', err);
        }
      }
    }

    const prevStatus = String(current.status || '').toUpperCase();
    const nextStatus = String(state.status || '').toUpperCase();
    const turnAdvanced = newlyCompletedSigners(current.signers, state.signers).length > 0;
    const terminalChanged =
      nextStatus !== prevStatus &&
      (nextStatus === 'FIRMADO' || nextStatus === 'RECHAZADO' || nextStatus === 'DEVUELTO');

    bag = setOrionDocumentInBag(bag, fid, state);

    // Firma por URL Orion: el webhook a veces no llega (URL mal apuntada / local).
    // Al sincronizar desde Orion, aplicar mismos efectos (tareas, bag, auth).
    if (turnAdvanced || terminalChanged) {
      try {
        const ctx = await getRequestOrionContext(pool, requestId);
        const outcome = await applyOrionWebhookToRequest(pool, {
          requestId,
          fileId: fid,
          bag,
          fieldId: loaded.field.id_form_field,
          status: nextStatus || 'EN_PROCESO',
          noteAuthorUserId: ctx?.id_requester ?? null,
          auditSummary:
            turnAdvanced || terminalChanged
              ? `Sincronizado desde Orion (${nextStatus || 'EN_PROCESO'}).`
              : null,
          patch: {
            orionDocumentId: state.orionDocumentId,
            externalRef: state.externalRef,
            status: nextStatus || state.status,
            signedFileUrl: state.signedFileUrl ?? null,
            signedAt: state.signedAt ?? null,
            signers: state.signers,
            versions: state.versions,
            auditSummary: state.auditSummary ?? null,
          },
        });
        bag = outcome.bag;
      } catch (err) {
        console.warn('[orion/syncOrionDocumentState] applyWebhook:', err);
      }
    }
  }

  const bagAfter = serializeOrionSignatureBagBag(bag);
  if (bagAfter !== bagBefore) {
    await upsertOrionFormBag(pool, requestId, loaded.field.id_form_field, bag);
  }

  const primaryId = requested || targets[0]!;
  return {
    state: getOrionDocumentFromBag(bag, primaryId),
    bag,
    fileId: primaryId,
  };
}

export type RepairOrionDocumentResult = {
  requestId: number;
  fileId: string;
  orionDocumentId: string | null;
  rebuiltPdf: boolean;
  versions: number;
  signedCount: number;
  error?: string;
};

/**
 * Corrige documentos ya firmados: regenera PDF en Orion + reconstruye versiones en Kronos.
 */
export async function repairOrionDocuments(
  pool: SqlPool,
  params: { requestId?: number | null; all?: boolean } = {}
): Promise<{ repaired: RepairOrionDocumentResult[]; total: number }> {
  const requestIds: number[] = [];

  if (params.requestId != null && Number.isInteger(params.requestId) && params.requestId > 0) {
    requestIds.push(params.requestId);
  } else if (params.all) {
    const rows = await pool.request().query(`
      SELECT DISTINCT rfv.id_request_general AS id_request
      FROM request_form_value rfv
      INNER JOIN process_form_field pff ON pff.id = rfv.id_form_field
      WHERE pff.field_type = 'orion_signature'
        AND rfv.value_text IS NOT NULL
        AND LEN(LTRIM(RTRIM(rfv.value_text))) > 2
      ORDER BY rfv.id_request_general DESC
    `);
    for (const row of rows.recordset as Array<{ id_request: number }>) {
      const id = Number(row.id_request);
      if (Number.isInteger(id) && id > 0) requestIds.push(id);
    }
  } else {
    throw Object.assign(new Error('Indique requestId o all=true'), { status: 400 });
  }

  const repaired: RepairOrionDocumentResult[] = [];

  for (const requestId of requestIds) {
    const loaded = await loadOrionFormBag(pool, requestId);
    if (!loaded) {
      repaired.push({
        requestId,
        fileId: ORION_LEGACY_FILE_ID,
        orionDocumentId: null,
        rebuiltPdf: false,
        versions: 0,
        signedCount: 0,
        error: 'Sin campo orion_signature',
      });
      continue;
    }

    let bag = loaded.bag;
    const fileIds = Object.keys(bag.documents);
    if (fileIds.length === 0) {
      repaired.push({
        requestId,
        fileId: ORION_LEGACY_FILE_ID,
        orionDocumentId: null,
        rebuiltPdf: false,
        versions: 0,
        signedCount: 0,
        error: 'Sin documentos en bag',
      });
      continue;
    }

    for (const fileId of fileIds) {
      const current = getOrionDocumentFromBag(bag, fileId);
      const orionDocumentId = String(current.orionDocumentId || '').trim() || null;
      if (!orionDocumentId) {
        repaired.push({
          requestId,
          fileId,
          orionDocumentId: null,
          rebuiltPdf: false,
          versions: current.versions?.length ?? 0,
          signedCount: 0,
          error: 'Sin orionDocumentId',
        });
        continue;
      }

      let rebuiltPdf = false;
      let error: string | undefined;
      const signedCount = (current.signers ?? []).filter((s) => isSignerCompleted(s.status)).length;

      if (signedCount > 0) {
        const resolved = await resolveOriginalPdfBase64({
          fileId,
          originalFileUrl: current.originalFileUrl,
          versions: current.versions,
        });

        const rebuild = await rebuildOrionSignedPdf(orionDocumentId, {
          originalPdfBase64: resolved.base64,
        });

        if (rebuild.ok) {
          rebuiltPdf = true;
          error = undefined;
          if (resolved.sourceUrl && !current.originalFileUrl) {
            bag = setOrionDocumentInBag(bag, fileId, {
              ...current,
              originalFileUrl: resolved.sourceUrl,
            });
          }
        } else {
          error = rebuild.error || `Orion rebuild ${rebuild.status}`;
          if (!resolved.base64) {
            error = `${error} (sin PDF original en bag/OneDrive)`;
          }
        }
      }

      const live = await getOrionDocument(orionDocumentId);
      const externalRef =
        current.externalRef ||
        buildOrionExternalRef(requestId, fileId === ORION_LEGACY_FILE_ID ? null : fileId);
      const latest = getOrionDocumentFromBag(bag, fileId);
      let state =
        live.ok && live.data
          ? mergeOrionSignatureState(
              latest,
              mapOrionResponseToState(externalRef, live.data, fileId, latest.fileName)
            )
          : { ...latest };

      state = rebuildOrionVersionHistory(
        state,
        state.originalFileUrl ?? latest.originalFileUrl ?? null,
        buildOrionSignedFileApiUrl(orionDocumentId)
      );
      bag = setOrionDocumentInBag(bag, fileId, state);

      repaired.push({
        requestId,
        fileId,
        orionDocumentId,
        rebuiltPdf,
        versions: state.versions?.length ?? 0,
        signedCount,
        error,
      });
    }

    await upsertOrionFormBag(pool, requestId, loaded.field.id_form_field, bag);
  }

  return { repaired, total: repaired.length };
}

export async function persistOrionSignatureFields(
  pool: SqlPool,
  params: {
    requestId: number;
    fileId: string;
    fields: SignatureFieldPlacement[];
  }
): Promise<{ state: OrionSignatureState; bag: OrionSignatureBagBag }> {
  const loaded = await loadOrionFormBag(pool, params.requestId);
  if (!loaded) {
    throw Object.assign(new Error('Campo orion_signature no encontrado'), { status: 404 });
  }

  const fileId = String(params.fileId || '').trim();
  const current = getOrionDocumentFromBag(loaded.bag, fileId);
  const orionDocumentId = String(current.orionDocumentId || '').trim();
  if (!orionDocumentId) {
    throw Object.assign(new Error('Documento Orion no creado aún para este adjunto'), {
      status: 400,
    });
  }

  const split = splitValidatorFields(params.fields);
  const normalized = normalizeFieldsForStorage(split.signerFields, orionDocumentId);
  const payload = toOrionSignatureFields(normalized);
  const approvedValidators = (current.review?.approvals ?? []).filter(
    (a) => a.decision === 'APROBADO' && a.email
  );
  const validatorFields = normalizeValidatorFields(
    split.validatorFields,
    approvedValidators,
    orionDocumentId
  ) as OrionSignatureState['validatorFields'];

  // Preferido: Bearer de integración (Orion: POST .../documents/{id}/signature-fields).
  let saved = await saveOrionSignatureFields({
    orionDocumentId,
    signatureFields: payload,
  });
  let embedUrl: string | null = current.embedUrl ?? null;

  const needsEmbedFallback =
    !saved.ok &&
    (saved.status === 404 ||
      saved.status === 405 ||
      /not found|no expone|404/i.test(String(saved.error || '')));

  if (needsEmbedFallback) {
    const resolveFreshEmbed = async (
      fallbackUrl: string | null
    ): Promise<{ embedUrl: string | null; embedToken: string }> => {
      const live = await getOrionDocument(orionDocumentId);
      const liveUrl =
        live.ok && live.data?.embedUrl ? String(live.data.embedUrl).trim() : '';
      const nextUrl = liveUrl || fallbackUrl;
      const nextToken = parseEmbedTokenFromUrl(nextUrl);
      if (!nextToken) {
        throw Object.assign(
          new Error(
            'No se obtuvo un token de embed vigente de Orion. Vuelva a abrir “Preparar documento”.'
          ),
          { status: 502 }
        );
      }
      return { embedUrl: nextUrl, embedToken: nextToken };
    };

    let embedToken: string;
    ({ embedUrl, embedToken } = await resolveFreshEmbed(current.embedUrl ?? null));
    saved = await saveOrionSignatureFields({
      orionDocumentId,
      embedToken,
      signatureFields: payload,
    });

    const tokenExpired =
      !saved.ok &&
      (saved.status === 401 ||
        saved.status === 403 ||
        /embed|token|expir|inv[aá]lid/i.test(String(saved.error || '')));

    if (tokenExpired) {
      ({ embedUrl, embedToken } = await resolveFreshEmbed(embedUrl));
      saved = await saveOrionSignatureFields({
        orionDocumentId,
        embedToken,
        signatureFields: payload,
      });
    }
  }

  if (!saved.ok) {
    const raw = String(saved.error || 'Orion rechazó las ubicaciones de firma');
    const message = /embed|token|expir|inv[aá]lid/i.test(raw)
      ? 'El token de embed de Orion expiró. Cierre el modal, abra de nuevo “Preparar documento” e intente guardar las ubicaciones.'
      : raw;
    throw Object.assign(new Error(message), {
      status: saved.status >= 400 ? saved.status : 502,
    });
  }

  const externalRef =
    current.externalRef ||
    buildOrionExternalRef(params.requestId, fileId === ORION_LEGACY_FILE_ID ? null : fileId);

  let merged = mergeOrionSignatureState(current, {
    signatureFields: normalized,
    validatorFields,
    embedUrl: saved.data?.embedUrl ?? embedUrl,
  });

  if (saved.data) {
    merged = mergeOrionSignatureState(
      merged,
      mapOrionResponseToState(externalRef, saved.data, fileId, current.fileName)
    );
    merged = { ...merged, signatureFields: normalized, validatorFields };
  }

  const bag = setOrionDocumentInBag(loaded.bag, fileId, merged);
  await upsertOrionFormBag(pool, params.requestId, loaded.field.id_form_field, bag);

  return { state: merged, bag };
}

export async function userHasOrionFirmaManage(
  pool: SqlPool,
  userId: string,
  _isAdmin = false
): Promise<boolean> {
  // Compat: “Firma digital” / manage = permiso Preparar.
  return userHasOrionPreparePermission(pool, userId, _isAdmin);
}

type OrionFirmaPermission = 'prepare' | 'sign' | 'fingerprint';

const SUB_URL = `LOWER(LTRIM(RTRIM(ISNULL(s.subprocess_url, N''))))`;
const SUB_NAME = `LOWER(LTRIM(RTRIM(ISNULL(s.subprocess, N''))))`;

const ORION_FIRMA_PERMISSION_MATCH: Record<OrionFirmaPermission, string> = {
  prepare: `${SUB_URL} IN (N'/process/firma/prepare', N'/process/firma/manage')
    OR ${SUB_NAME} LIKE N'%preparar firma%'
    OR ${SUB_NAME} LIKE N'%firma digital%'`,
  sign: `${SUB_URL} = N'/process/firma/sign'
    OR ${SUB_NAME} LIKE N'%firmar documento%'`,
  fingerprint: `${SUB_URL} = N'/process/firma/fingerprint'
    OR ${SUB_NAME} LIKE N'%registrar huella%'
    OR ${SUB_NAME} LIKE N'%poner huella%'`,
};

/**
 * Los permisos de firma se asignan por empresa. Con `requestId` solo vale el
 * permiso de la empresa de esa solicitud: fuera de su empresa, nadie prepara
 * ni firma sin el permiso de firmas en la empresa del documento.
 */
async function userHasOrionFirmaPermission(
  pool: SqlPool,
  userId: string,
  permission: OrionFirmaPermission,
  requestId?: number | null
): Promise<boolean> {
  if (!userId) return false;
  const scoped = Number.isInteger(requestId) && Number(requestId) > 0;
  const request = pool.request().input('id_user', sql.NVarChar(255), userId);
  if (scoped) request.input('requestId', sql.Int, Number(requestId));
  const permitted = await request.query(`
    SELECT TOP 1 suc.id_subprocess_user_company AS id
    FROM subprocess_user_company suc
    INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
    INNER JOIN subprocess s ON s.id_subprocess = suc.id_subprocess
    WHERE cu.id_user = @id_user
      AND (${ORION_FIRMA_PERMISSION_MATCH[permission]})
      ${scoped ? 'AND cu.id_company = (SELECT rg.id_company FROM requests_general rg WHERE rg.id = @requestId)' : ''}
  `);
  return Boolean(permitted.recordset[0]?.id);
}

/** Permiso Preparar firma (URL prepare o legacy manage). Sin bypass admin. */
export async function userHasOrionPreparePermission(
  pool: SqlPool,
  userId: string,
  _isAdmin = false,
  requestId?: number | null
): Promise<boolean> {
  void _isAdmin;
  return userHasOrionFirmaPermission(pool, userId, 'prepare', requestId);
}

/** Resuelve id Kronos desde sesión (id o email). */
export async function resolveOrionActorUserId(
  pool: SqlPool,
  params: { userId?: string | null; email?: string | null }
): Promise<string | null> {
  const uid = String(params.userId || '').trim();
  if (uid) {
    const byId = await pool
      .request()
      .input('id', sql.NVarChar(255), uid)
      .query(`SELECT TOP 1 id FROM [user] WHERE id = @id`);
    if (byId.recordset[0]?.id) return String(byId.recordset[0].id);
  }
  const email = String(params.email || '')
    .trim()
    .toLowerCase();
  if (!email) return null;
  const byEmail = await pool
    .request()
    .input('email', sql.NVarChar(255), email)
    .query(`
      SELECT TOP 1 id FROM [user]
      WHERE LOWER(LTRIM(RTRIM(email))) = @email
    `);
  return byEmail.recordset[0]?.id ? String(byEmail.recordset[0].id) : null;
}

/** Permiso Firmar documento. Sin bypass admin. */
export async function userHasOrionSignPermission(
  pool: SqlPool,
  userId: string,
  _isAdmin = false,
  requestId?: number | null
): Promise<boolean> {
  void _isAdmin;
  return userHasOrionFirmaPermission(pool, userId, 'sign', requestId);
}

/**
 * Permiso Registrar huella.
 * Sin él: no se puede exigir/colocar huella en preparación ni aportar huella al firmar.
 */
export async function userHasOrionFingerprintPermission(
  pool: SqlPool,
  userId: string,
  _isAdmin = false,
  requestId?: number | null
): Promise<boolean> {
  void _isAdmin;
  return userHasOrionFirmaPermission(pool, userId, 'fingerprint', requestId);
}

/**
 * Puede preparar firma en la solicitud: solo permiso Preparar (no creador/admin automático).
 */
export async function userCanManageOrionRequest(
  pool: SqlPool,
  requestId: number,
  userId: string,
  _isAdmin: boolean
): Promise<boolean> {
  void _isAdmin;
  if (!userId) return false;
  return userHasOrionPreparePermission(pool, userId, false, requestId);
}

/**
 * Preparador de documento del flujo: asignado en Administración de flujo →
 * “Preparadores documento” (preparers_process_category).
 * Tiene que ir junto con el permiso Preparar firma; no basta el permiso solo.
 */
export async function userIsOrionFlowSignatureResponsible(
  pool: SqlPool,
  requestId: number,
  userId: string
): Promise<boolean> {
  const uid = String(userId || '').trim();
  if (!uid || !Number.isInteger(requestId) || requestId <= 0) return false;

  try {
    const assigned = await pool
      .request()
      .input('requestId', sql.Int, requestId)
      .input('userId', sql.NVarChar(1000), uid)
      .query(`
        SELECT TOP 1 1 AS ok
        FROM process_category_request_general pcrg
        INNER JOIN preparers_process_category ppc
          ON ppc.id_process_category = pcrg.id_process_category
        WHERE pcrg.id_request_general = @requestId
          AND LTRIM(RTRIM(CAST(ppc.id_preparer AS NVARCHAR(1000)))) = LTRIM(RTRIM(@userId))
      `);
    return Boolean(assigned.recordset[0]);
  } catch (err) {
    // Tabla aún no migrada: no conceder acceso por defecto.
    console.warn('[orion] preparers_process_category no disponible:', err);
    return false;
  }
}

/**
 * Solo identidad de preparador: permiso Preparar + lista Preparadores documento.
 * No exige “sin firmas” (sirve para invitar / reenviar URL con el flujo ya en curso).
 */
export async function assertUserIsOrionDocumentPreparer(
  pool: SqlPool,
  params: {
    requestId: number;
    userId: string;
    userEmail?: string;
    isAdmin?: boolean;
  }
): Promise<{ ctx: RequestOrionContext; actorId: string }> {
  const actorId =
    (await resolveOrionActorUserId(pool, {
      userId: params.userId,
      email: params.userEmail,
    })) || String(params.userId || '').trim();

  if (!actorId) {
    throw Object.assign(new Error('No se pudo identificar al usuario'), { status: 401 });
  }

  const canManage = await userCanManageOrionRequest(
    pool,
    params.requestId,
    actorId,
    Boolean(params.isAdmin)
  );
  if (!canManage) {
    throw Object.assign(
      new Error(
        'No tiene permiso “Preparar firma”. Asígueselo en Administración → Usuarios.'
      ),
      { status: 403 }
    );
  }

  const ctx = await getRequestOrionContext(pool, params.requestId);
  if (!ctx) {
    throw Object.assign(new Error('Solicitud no encontrada'), { status: 404 });
  }

  const isFlowResponsible = await userIsOrionFlowSignatureResponsible(
    pool,
    params.requestId,
    actorId
  );
  if (!isFlowResponsible) {
    throw Object.assign(
      new Error(
        'Solo un preparador documento asignado al flujo (Administración de flujo → Preparadores documento) puede gestionar firmas de esta solicitud.'
      ),
      { status: 403 }
    );
  }

  return { ctx, actorId };
}

/**
 * Edición de preparación: preparador + abierta + sin firmas completadas.
 */
export async function assertUserCanEditOrionPreparation(
  pool: SqlPool,
  params: {
    requestId: number;
    userId: string;
    userEmail: string;
    isAdmin?: boolean;
    fileId?: string | null;
  }
): Promise<{ ctx: RequestOrionContext; state: OrionSignatureState | null }> {
  const { canEditOrionPreparation, hasAnyCompletedOrionSignature } = await import(
    './permissions'
  );
  const { ctx, actorId } = await assertUserIsOrionDocumentPreparer(pool, params);

  const locked = await isOrionRequestWorkflowLocked(pool, params.requestId);
  if (locked) {
    throw Object.assign(new Error('La solicitud está cerrada; no se puede editar la preparación.'), {
      status: 403,
    });
  }

  let state: OrionSignatureState | null = null;
  if (params.fileId) {
    const loaded = await loadOrionFormBag(pool, params.requestId);
    if (loaded) {
      state = getOrionDocumentFromBag(loaded.bag, params.fileId);
    }
  }

  if (hasAnyCompletedOrionSignature(state)) {
    throw Object.assign(
      new Error(
        'Ya hay firmas en este documento: no se pueden cambiar firmantes ni posiciones. Puede usar Invitar / URL de firma para los pendientes.'
      ),
      { status: 403 }
    );
  }

  const allowed = canEditOrionPreparation({
    canManage: true,
    workflowLocked: locked,
    state,
    isFlowResponsible: true,
  });

  if (!allowed) {
    throw Object.assign(
      new Error(
        'No se puede editar la preparación del documento en el estado actual.'
      ),
      { status: 403 }
    );
  }

  void actorId;
  return { ctx, state };
}

/** Marca un PDF como para firmar o solo ver (preparador documento del flujo + permiso Preparar). */
export async function setOrionDocumentSignatureIntent(
  pool: SqlPool,
  params: {
    requestId: number;
    userId: string;
    userEmail: string;
    isAdmin?: boolean;
    fileId: string;
    fileName?: string | null;
    intent: 'sign' | 'view';
    originalFileUrl?: string | null;
  }
): Promise<{ state: OrionSignatureState; bag: OrionSignatureBagBag; fileId: string }> {
  const fileId = String(params.fileId || '').trim();
  if (!fileId) {
    throw Object.assign(new Error('fileId es obligatorio'), { status: 400 });
  }
  if (params.intent !== 'sign' && params.intent !== 'view') {
    throw Object.assign(new Error('intent inválido'), { status: 400 });
  }

  const canManage = await userCanManageOrionRequest(
    pool,
    params.requestId,
    params.userId,
    Boolean(params.isAdmin)
  );
  if (!canManage) {
    throw Object.assign(
      new Error(
        'No tiene permiso “Preparar firma”. Asígueselo en Administración → Usuarios.'
      ),
      { status: 403 }
    );
  }

  const locked = await isOrionRequestWorkflowLocked(pool, params.requestId);
  if (locked) {
    throw Object.assign(new Error('La solicitud está cerrada'), { status: 403 });
  }

  const ctx = await getRequestOrionContext(pool, params.requestId);
  if (!ctx) {
    throw Object.assign(new Error('Solicitud no encontrada'), { status: 404 });
  }

  const isFlowResponsible = await userIsOrionFlowSignatureResponsible(
    pool,
    params.requestId,
    params.userId
  );
  if (!isFlowResponsible) {
    throw Object.assign(
      new Error(
        'Solo un preparador documento asignado al flujo puede marcar el documento como “Para firmar” o “Solo ver”.'
      ),
      { status: 403 }
    );
  }

  const { field, bag: loadedBag } = await loadOrionFormBagEnsured(pool, params.requestId);
  const current = getOrionDocumentFromBag(loadedBag, fileId);

  if (params.intent === 'view') {
    if (hasAnyCompletedSignatureLocal(current)) {
      throw Object.assign(
        new Error(
          'No se puede pasar a “Solo ver”: el documento ya tiene firmas. Debe permanecer en Orion.'
        ),
        { status: 422 }
      );
    }
    // Documento ya en Orion / con firmantes: el destino quedó fijado; Solo ver = solo OneDrive.
    if (hasOrionActiveSignFlow(current)) {
      throw Object.assign(
        new Error(
          brandText('No se puede pasar a “Solo ver”: el PDF ya está en Orion (preparado o con firmantes). Solo ver aplica mientras el archivo viva solo en OneDrive SynerLink.')
        ),
        { status: 422 }
      );
    }
  }

  const next: OrionSignatureState = {
    ...current,
    fileId,
    fileName: params.fileName ?? current.fileName ?? null,
    originalFileUrl: params.originalFileUrl ?? current.originalFileUrl ?? null,
    signatureIntent: params.intent,
  };

  const bag = setOrionDocumentInBag(loadedBag, fileId, next);
  await upsertOrionFormBag(pool, params.requestId, field.id_form_field, bag);
  return { state: next, bag, fileId };
}

function hasAnyCompletedSignatureLocal(state: OrionSignatureState | null | undefined): boolean {
  return (state?.signers ?? []).some((s) =>
    ['FIRMADO', 'SIGNED', 'COMPLETED'].includes(String(s.status || '').toUpperCase())
  );
}

/** Solicitud cerrada (resuelta/cancelada) → no editar firmantes. */
export async function isOrionRequestWorkflowLocked(
  pool: SqlPool,
  requestId: number
): Promise<boolean> {
  const result = await pool
    .request()
    .input('id', sql.Int, requestId)
    .query(`SELECT TOP 1 status_req FROM requests_general WHERE id = @id`);

  const status = Number(result.recordset[0]?.status_req);
  return status === 2 || status === 3;
}

function normalizeSignerEmail(email?: string | null): string {
  return String(email || '').trim().toLowerCase();
}

/**
 * Sincroniza el estado desde Orion tras la firma de un firmante y cierra su tarea.
 */
export async function finalizeSignerTurn(
  pool: SqlPool,
  params: {
    requestId: number;
    userId: string;
    userEmail: string;
    fileId?: string | null;
    /** Rúbrica opcional enviada en el mismo accept-sign (Orion la persiste si falta). */
    signatureDataUrl?: string | null;
    /** Huella nueva (reemplaza la de "Mi huella"). Sin imagen, Orion usa la registrada. */
    fingerprintDataUrl?: string | null;
    /** Consentimiento del turno. La identidad (nombre, cédula, cargo) sale de Orion. */
    identity?: Partial<SignerAcceptIdentity> | null;
    /**
     * Consentimiento ya resuelto por el caller (evita un GET extra a Orion). Puede venir como
     * promesa para que la consulta a Orion corra mientras se carga el documento; se espera
     * justo antes de firmar (si la promesa falla, no se firma).
     * Si no viene, se consulta en Orion como antes.
     */
    personConsent?:
      | { hasSigningLegalConsent: boolean; hasBiometricConsent: boolean }
      | Promise<{ hasSigningLegalConsent: boolean; hasBiometricConsent: boolean }>
      | null;
  }
): Promise<{
  state: OrionSignatureState;
  bag: OrionSignatureBagBag;
  fileId: string;
  signerCompleted: boolean;
  tasksUpdated: number;
  requestClosed: boolean;
  signerTasksClosed: number;
  signerTasksOpened: number;
  currentSignerEmail: string | null;
}> {
  const startedAt = Date.now();
  const timings: Record<string, number> = {};
  const mark = (step: string) => {
    timings[step] = Date.now() - startedAt;
  };

  // Permiso y documento en paralelo (dos consultas a la BD independientes).
  const [canSign, loaded] = await Promise.all([
    userHasOrionSignPermission(pool, params.userId, false, params.requestId),
    loadOrionFormBag(pool, params.requestId),
  ]);
  mark('permisoYDocumento');
  if (!canSign) {
    throw Object.assign(
      new Error(
        'No tiene permiso “Firmar documento” en la empresa de esta solicitud. Sin ese permiso no puede firmar aunque esté asignado como firmante. Asígueselo en Administración → Usuarios, en esa empresa.'
      ),
      { status: 403 }
    );
  }

  if (!loaded) {
    throw Object.assign(new Error('Campo orion_signature no encontrado'), { status: 404 });
  }

  let { bag } = loaded;
  const me = normalizeSignerEmail(params.userEmail);

  let fileId = String(params.fileId || '').trim();
  if (!fileId) {
    // Si no viene fileId, buscar el doc donde el usuario es firmante pendiente
    for (const [fid, doc] of Object.entries(bag.documents)) {
      const pending = getCurrentPendingSigner(doc.signers);
      if (pending && normalizeSignerEmail(pending.email) === me) {
        fileId = fid;
        break;
      }
    }
  }
  if (!fileId) {
    fileId = Object.keys(bag.documents)[0] || ORION_LEGACY_FILE_ID;
  }

  const current = getOrionDocumentFromBag(bag, fileId);
  if (!current.orionDocumentId) {
    throw Object.assign(new Error('No hay documento Orion para este archivo'), { status: 422 });
  }

  const previousSigners = current.signers;
  // La empresa de la solicitud (para Orion) se consulta mientras se espera a Orion. El error se
  // guarda y se lanza recién cuando se usa, como antes.
  const signerCtxPromise = getRequestOrionContext(pool, params.requestId).then(
    (value) => ({ value, error: null as unknown }),
    (error: unknown) => ({ value: null, error })
  );
  const externalRef =
    current.externalRef ||
    buildOrionExternalRef(params.requestId, fileId === ORION_LEGACY_FILE_ID ? null : fileId);

  // Si el bag local ya dice que es mi turno, no esperar GET a Orion (~1–2 s): accept-sign
  // valida de nuevo. Solo consultamos Orion si el turno local no está claro.
  const localPendingEarly = getCurrentPendingSigner(current.signers);
  const localIsMyTurnEarly = Boolean(
    localPendingEarly && normalizeSignerEmail(localPendingEarly.email) === me
  );
  let liveState = current;
  if (!localIsMyTurnEarly) {
    const live = await getOrionDocument(current.orionDocumentId);
    mark('consultaOrion');
    if (!live.ok || !live.data) {
      throw Object.assign(new Error(live.error || 'No se pudo consultar Orion'), {
        status: live.status >= 500 ? 503 : 502,
      });
    }
    liveState = mergeOrionSignatureState(
      current,
      mapOrionResponseToState(externalRef, live.data, fileId, current.fileName)
    );
    // No reponer huella legacy desde Orion; migrar docs actuales antes de validar.
    liveState = preserveOrionFingerprintPrefs(current, liveState);
    const beforeFp = liveState;
    liveState = normalizeOrionFingerprintRequirements(liveState);
    if (liveState !== beforeFp) {
      bag = setOrionDocumentInBag(bag, fileId, liveState);
      await upsertOrionFormBag(pool, params.requestId, loaded.field.id_form_field, bag);
      if (liveState.orionDocumentId) {
        try {
          const signerRequireFingerprint: Record<string, boolean> = {};
          const signerRequireFingerprintByOrder: Record<string, boolean> = {};
          const emailCounts = new Map<string, number>();
          for (const s of liveState.signers ?? []) {
            const email = String(s.email || '').trim().toLowerCase();
            if (!email) continue;
            emailCounts.set(email, (emailCounts.get(email) ?? 0) + 1);
          }
          for (const s of liveState.signers ?? []) {
            const order = Number(s.order);
            if (Number.isFinite(order) && order > 0) {
              signerRequireFingerprintByOrder[String(order)] = s.requireFingerprint === true;
            }
            const email = String(s.email || '').trim().toLowerCase();
            if (!email) continue;
            if ((emailCounts.get(email) ?? 0) === 1) {
              signerRequireFingerprint[email] = s.requireFingerprint === true;
            }
          }
          await saveOrionSignatureFields({
            orionDocumentId: String(liveState.orionDocumentId),
            signatureFields: toOrionSignatureFields(liveState.signatureFields ?? []),
            signerRequireFingerprint,
            signerRequireFingerprintByOrder,
          });
        } catch (err) {
          console.warn('[orion/complete-sign] normalize fingerprint → Orion:', err);
        }
      }
    }
  } else {
    mark('consultaOrion');
  }

  const mySlots = liveState.signers?.filter(
    (s) => normalizeSignerEmail(s.email) === me
  );
  if (!mySlots?.length) {
    throw Object.assign(new Error('No es firmante de este documento'), { status: 403 });
  }

  const pending = getCurrentPendingSigner(liveState.signers);
  const isMyTurn = Boolean(pending && normalizeSignerEmail(pending.email) === me);
  // Completó todas sus apariciones (mismo email puede tener varios slots).
  const alreadyCompletedAll = allSlotsCompletedForEmail(liveState.signers, me);
  // Firmante activo de ESTE turno (no el primer slot del email).
  const turnSigner = isMyTurn && pending ? pending : mySlots[0]!;

  if (alreadyCompletedAll) {
    // Idempotente: Orion/Kronos ya tienen su firma. No volver a llamar accept-sign.
    liveState = applyOrionVersionHistory({
      previous: current,
      next: liveState,
      previousSigners,
      originalUrl: liveState.originalFileUrl ?? current.originalFileUrl ?? null,
    });
    const statusUpperDone = String(liveState.status || 'EN_PROCESO').toUpperCase();
    const outcomeDone = await applyOrionWebhookToRequest(pool, {
      requestId: params.requestId,
      status: statusUpperDone,
      auditSummary: liveState.auditSummary,
      noteAuthorUserId: params.userId,
      patch: liveState,
      fileId,
      bag,
      fieldId: loaded.field.id_form_field,
    });
    return {
      state: outcomeDone.state,
      bag: outcomeDone.bag,
      fileId: outcomeDone.fileId,
      signerCompleted: true,
      tasksUpdated: outcomeDone.tasksUpdated,
      requestClosed: outcomeDone.requestClosed,
      signerTasksClosed: outcomeDone.signerTasksClosed,
      signerTasksOpened: outcomeDone.signerTasksOpened,
      currentSignerEmail: outcomeDone.currentSignerEmail,
    };
  }

  if (!isMyTurn) {
    throw Object.assign(new Error('Aún no es su turno para firmar'), { status: 403 });
  }

  // Plazo 24h vive en el bag Kronos (Orion no lo gestiona).
  const localPending = getCurrentPendingSigner(current.signers);
  if (isSignerTurnExpired(localPending)) {
    throw Object.assign(
      new Error(
        'Su plazo de 24 horas para firmar venció. Solicite firmar este documento al líder del proceso.'
      ),
      { status: 403 }
    );
  }

  // Aplicar firma real en Orion (rúbrica guardada o signatureDataUrl)
  {
    const consent = params.identity ?? null;
    // Identidad del turno (cédula/cargo editables en el modal de confirmación).
    const identity =
      consent?.fullName?.trim() ||
      consent?.idNumber?.trim() ||
      typeof consent?.jobTitle === 'string'
        ? normalizeSignerIdentity(consent, turnSigner.name || params.userEmail)
        : null;
    // Consentimiento a nivel persona (Orion users.*): no exigir checkbox por documento.
    const personConsent = await params.personConsent;
    mark('consentimiento');
    // Si el route ya resolvió consentimiento (o el cliente lo afirmó), no volver a Orion.
    let personHasSigning = Boolean(personConsent?.hasSigningLegalConsent);
    let personHasBiometric = Boolean(personConsent?.hasBiometricConsent);
    if (!personConsent) {
      try {
        const consentRes = await getOrionPersonConsent(params.userEmail);
        if (consentRes.ok && consentRes.data) {
          personHasSigning = Boolean(consentRes.data.hasSigningLegalConsent);
          personHasBiometric = Boolean(consentRes.data.hasBiometricConsent);
        }
      } catch {
        /* si falla, caer al flag del formulario */
      }
    }
    const termsOk = consent?.acceptedTerms === true || personHasSigning;
    if (!termsOk) {
      throw Object.assign(new Error(SIGNING_LEGAL_CONSENT_REQUIRED_MESSAGE), { status: 422 });
    }
    const needsFingerprint = turnSigner.requireFingerprint === true;
    if (needsFingerprint) {
      const canFingerprint = await userHasOrionFingerprintPermission(
        pool,
        params.userId,
        false,
        params.requestId
      );
      if (!canFingerprint) {
        throw Object.assign(
          new Error(
            'No tiene permiso “Registrar huella”. Sin ese permiso no puede aportar huella en este documento. Asígueselo en Administración → Usuarios.'
          ),
          { status: 403 }
        );
      }
    }
    // Sin imagen, Orion usa la huella de "Mi huella" (FINGERPRINT_NOT_REGISTERED si no hay).
    const fingerprintDataUrl = needsFingerprint
      ? String(params.fingerprintDataUrl || '').trim()
      : '';
    const biometricOk = consent?.acceptedBiometric === true || personHasBiometric;
    if (needsFingerprint && !biometricOk) {
      throw Object.assign(new Error(BIOMETRIC_CONSENT_REQUIRED_MESSAGE), { status: 422 });
    }
    const signerCtxResult = await signerCtxPromise;
    if (signerCtxResult.error) throw signerCtxResult.error;
    const signerCtx = signerCtxResult.value;
    // Mapa estático ORION_TENANT_MAP; el PR de sincronización lo cambia por el registro vivo.
    const companySlug = signerCtx ? resolveOrionTenantId(signerCtx.id_company) : null;
    // La rúbrica dibujada en el turno reemplaza la guardada en Orion; sin ella se usa la guardada.
    const biometricAcceptedAt = new Date().toISOString();
    const acceptPayload = {
      signatureDataUrl: params.signatureDataUrl,
      // Nunca enviar huella en un turno que no la exige (evita 422 biométrico en Orion).
      fingerprintDataUrl: fingerprintDataUrl.startsWith('data:image/') ? fingerprintDataUrl : null,
      requireFingerprint: needsFingerprint,
      signOrder: Number(turnSigner.order) || null,
      signerId: String(turnSigner.signerId || turnSigner.id || '').trim() || null,
      companySlug,
      legalConsentAccepted: true as const,
      legalConsentKind: 'ELECTRONIC' as const,
      ...(needsFingerprint
        ? {
            biometricConsentAccepted: true as const,
            biometricConsentVersion: BIOMETRIC_CONSENT_VERSION,
            biometricConsentAcceptedAt: biometricAcceptedAt,
          }
        : {}),
      // Orion solo usa estos datos si el campo está vacío en su perfil.
      ...(identity
        ? {
            fullName: identity.fullName,
            idDocumentType: identity.idDocumentType,
            idNumber: identity.idNumber,
            companyName: identity.companyName,
            companyNit: identity.companyNit,
            jobTitle: identity.jobTitle,
          }
        : {}),
    };

    let accept = await acceptOrionSignerTurn(
      current.orionDocumentId,
      params.userEmail,
      acceptPayload
    );
    mark('firmaEnOrion');

    // Orion a veces pierde el PDF en disco; reenviar el original desde OneDrive y reintentar.
    const needsOriginalPdf =
      !accept.ok &&
      /original|almacenamiento|storage|pdf/i.test(String(accept.error || '')) &&
      (accept.status === 422 || accept.status === 404 || accept.status === 409);

    if (needsOriginalPdf) {
      const resolved = await resolveOriginalPdfBase64({
        fileId,
        originalFileUrl: current.originalFileUrl ?? null,
        versions: current.versions,
      });
      if (resolved.base64) {
        if (resolved.sourceUrl && resolved.sourceUrl !== current.originalFileUrl) {
          liveState = {
            ...liveState,
            originalFileUrl: resolved.sourceUrl,
          };
        }
        // Restaurar PDF en Orion y luego reintentar la firma.
        await rebuildOrionSignedPdf(String(current.orionDocumentId), {
          originalPdfBase64: resolved.base64,
        });
        accept = await acceptOrionSignerTurn(current.orionDocumentId, params.userEmail, {
          ...acceptPayload,
          originalPdfBase64: resolved.base64,
        });
      } else if (!accept.ok) {
        throw Object.assign(
          new Error(
            'PDF original no disponible en OneDrive/almacenamiento. Vuelva a adjuntar el documento o reabra la gestión del PDF.'
          ),
          { status: 422 }
        );
      }
    }

    const alreadyDoneOnOrion =
      !accept.ok &&
      (accept.code === 'SIGNER_ALREADY_SIGNED' ||
        /ya complet[oó]|already\s*complet|already\s*sign|firmante ya/i.test(
          String(accept.error || '')
        ));

    if (alreadyDoneOnOrion) {
      // Orion ya registró la firma (doble clic / reintento). Sincronizar y tratar como OK.
      const refreshed = await getOrionDocument(current.orionDocumentId);
      if (refreshed.ok && refreshed.data) {
        liveState = mergeOrionSignatureState(
          liveState,
          mapOrionResponseToState(externalRef, refreshed.data, fileId, current.fileName)
        );
      }
      const turnKeyDone = signerSlotKey(turnSigner);
      const forcedDone = orderedSigners(liveState.signers).map((s, idx) => {
        if (signerSlotKey(s, idx) !== turnKeyDone) return s;
        if (isSignerCompleted(s.status)) return s;
        return {
          ...s,
          status: 'FIRMADO' as const,
          signedAt: s.signedAt || new Date().toISOString(),
        };
      });
      liveState = {
        ...liveState,
        signers: forcedDone,
        status: allSignersCompleted(forcedDone)
          ? 'FIRMADO'
          : liveState.status && String(liveState.status).toUpperCase() !== 'BORRADOR'
            ? liveState.status
            : 'EN_PROCESO',
      };
    } else if (!accept.ok || !accept.data) {
      const status = accept.status || 502;
      const raw = String(accept.error || '').trim();
      const code = isOrionErrorCode(accept.code)
        ? accept.code
        : looksLikeFingerprintNotRegistered(raw)
          ? ('FINGERPRINT_NOT_REGISTERED' as const)
          : undefined;
      const message = code
        ? orionErrorMessage(code)
        : raw ||
          (status === 422
            ? 'No se pudo aplicar la firma. Verifique su rúbrica e intente de nuevo.'
            : status === 409
              ? 'Aún no es su turno para firmar.'
              : brandText('No se pudo confirmar la firma en GSS Firma (Orion).'));
      const httpStatus = code === 'SIGNER_NOT_FOUND' ? 404 : status === 404 ? 502 : status;
      throw Object.assign(new Error(message), {
        status: httpStatus,
        code,
        ...(code === 'FINGERPRINT_NOT_REGISTERED'
          ? { fingerprintProfileUrl: getOrionFingerprintProfileUrl() }
          : {}),
        ...(code === 'SIGNATURE_NOT_REGISTERED'
          ? { signatureProfileUrl: getOrionSignatureProfileUrl() }
          : {}),
      });
    } else {
      liveState = mergeOrionSignatureState(
        liveState,
        mapOrionResponseToState(externalRef, accept.data, fileId, current.fileName)
      );
      // Si Orion no marcó el slot, forzar FIRMADO del turno para abrir auth/tarea del siguiente.
      const turnKey = signerSlotKey(turnSigner);
      const forcedSigners = orderedSigners(liveState.signers).map((s, idx) => {
        if (signerSlotKey(s, idx) !== turnKey) return s;
        if (isSignerCompleted(s.status)) return s;
        return {
          ...s,
          status: 'FIRMADO' as const,
          signedAt: s.signedAt || new Date().toISOString(),
        };
      });
      liveState = {
        ...liveState,
        signers: forcedSigners,
        status: allSignersCompleted(forcedSigners)
          ? 'FIRMADO'
          : liveState.status && String(liveState.status).toUpperCase() !== 'BORRADOR'
            ? liveState.status
            : 'EN_PROCESO',
      };
    }
  }

  liveState = applyOrionVersionHistory({
    previous: current,
    next: liveState,
    previousSigners,
    originalUrl: liveState.originalFileUrl ?? current.originalFileUrl ?? null,
  });

  const statusUpper = String(liveState.status || 'EN_PROCESO').toUpperCase();
  const outcome = await applyOrionWebhookToRequest(pool, {
    requestId: params.requestId,
    status: statusUpper,
    auditSummary: liveState.auditSummary,
    noteAuthorUserId: params.userId,
    patch: liveState,
    fileId,
    bag,
    fieldId: loaded.field.id_form_field,
  });

  const completed = newlyCompletedSigners(previousSigners, outcome.state.signers);
  // PDF canónico en Orion: liberar copia SynerLink solo al cerrar el documento.
  // No bloquea la respuesta al firmante (puede ir a OneDrive varios segundos).
  if (allSignersCompleted(outcome.state.signers)) {
    void releaseSynerlinkOneDriveCopyAfterOrionPrepare(fileId).catch((err) => {
      console.warn('[orion/complete-sign] release SynerLink copy failed:', err);
    });
  }
  const turnOrder = Number(turnSigner.order);
  const justCompletedThisTurn = completed.some((s) => {
    if (Number.isFinite(turnOrder) && turnOrder > 0) {
      return Number(s.order) === turnOrder;
    }
    return normalizeSignerEmail(s.email) === me;
  });
  const signerCompleted =
    justCompletedThisTurn ||
    (isMyTurn &&
      outcome.state.signers?.some(
        (s) =>
          Number(s.order) === turnOrder && isSignerCompleted(s.status)
      )) ||
    allSlotsCompletedForEmail(outcome.state.signers, me);

  // Tras avanzar turno: nuevo plazo 24h para el firmante pendiente.
  let finalState = outcome.state;
  let finalBag = outcome.bag;
  if (signerCompleted && !allSignersCompleted(outcome.state.signers)) {
    finalState = {
      ...outcome.state,
      signers: applyPendingSignerTurnDeadline(outcome.state.signers),
    };
    finalBag = setOrionDocumentInBag(outcome.bag, fileId, finalState);
    await upsertOrionFormBag(pool, params.requestId, loaded.field.id_form_field, finalBag);
  }
  mark('tareasYAvisos');
  // Para ver en la consola del servidor qué paso de la firma es el lento (milisegundos acumulados).
  console.info(`[orion/complete-sign] solicitud ${params.requestId} tiempos (ms):`, timings);

  return {
    state: finalState,
    bag: finalBag,
    fileId: outcome.fileId,
    signerCompleted,
    tasksUpdated: outcome.tasksUpdated,
    requestClosed: outcome.requestClosed,
    signerTasksClosed: outcome.signerTasksClosed,
    signerTasksOpened: outcome.signerTasksOpened,
    currentSignerEmail: outcome.currentSignerEmail,
  };
}

/**
 * Firmante en turno devuelve el documento al coordinador (Orion DEVUELTO).
 * No cierra la solicitud Kronos.
 */
export async function returnDocumentFromSigner(
  pool: SqlPool,
  params: {
    requestId: number;
    userId: string;
    userEmail: string;
    fileId?: string | null;
    reason: string;
  }
): Promise<{
  state: OrionSignatureState;
  bag: OrionSignatureBagBag;
  fileId: string;
  tasksUpdated: number;
  requestClosed: boolean;
}> {
  const reason = String(params.reason || '').trim();
  if (reason.length < 3) {
    throw Object.assign(new Error('Indique el motivo de la devolución (mín. 3 caracteres).'), {
      status: 400,
    });
  }

  const loaded = await loadOrionFormBag(pool, params.requestId);
  if (!loaded) {
    throw Object.assign(new Error('Campo orion_signature no encontrado'), { status: 404 });
  }

  const me = normalizeSignerEmail(params.userEmail);
  let fileId = String(params.fileId || '').trim();
  if (!fileId) {
    for (const [fid, doc] of Object.entries(loaded.bag.documents)) {
      const pending = getCurrentPendingSigner(doc.signers);
      if (pending && normalizeSignerEmail(pending.email) === me) {
        fileId = fid;
        break;
      }
    }
  }
  if (!fileId) {
    fileId = Object.keys(loaded.bag.documents)[0] || ORION_LEGACY_FILE_ID;
  }

  const current = getOrionDocumentFromBag(loaded.bag, fileId);
  if (!current.orionDocumentId) {
    throw Object.assign(new Error('No hay documento Orion para este archivo'), { status: 422 });
  }

  const pending = getCurrentPendingSigner(current.signers);
  if (!pending || normalizeSignerEmail(pending.email) !== me) {
    throw Object.assign(new Error('Solo el firmante en turno puede devolver el documento'), {
      status: 403,
    });
  }

  const returned = await returnOrionDocument(current.orionDocumentId, {
    email: params.userEmail,
    reason,
  });
  // Rechazos de negocio de Orion: no aplicar DEVUELTO local sobre un estado inválido.
  if (
    !returned.ok &&
    (returned.code === 'DOCUMENT_CLOSED' || returned.code === 'SIGNER_NOT_FOUND')
  ) {
    throw Object.assign(new Error(orionErrorMessage(returned.code)), {
      status: returned.code === 'DOCUMENT_CLOSED' ? 409 : 404,
      code: returned.code,
    });
  }

  const externalRef =
    current.externalRef ||
    buildOrionExternalRef(params.requestId, fileId === ORION_LEGACY_FILE_ID ? null : fileId);

  let patch: OrionSignatureState;
  if (returned.ok && returned.data) {
    patch = mapOrionResponseToState(externalRef, returned.data, fileId, current.fileName);
  } else {
    // Orion puede no exponer /return o fallar (502): en Kronos igual marcamos DEVUELTO
    // para que quien gestiona pueda corregir y reenviar.
    console.warn(
      '[orion/return] Orion no devolvió OK; aplicando DEVUELTO local:',
      returned.status,
      returned.error
    );
    patch = {
      ...current,
      fileId,
      externalRef,
      status: 'DEVUELTO',
      returnReason: reason,
      returnedBy: params.userEmail,
      auditSummary: `Devuelto por ${params.userEmail}: ${reason}`,
      signers: (current.signers ?? []).map((s) => ({
        ...s,
        status: 'PENDIENTE',
        signedAt: null,
      })),
      updatedAt: new Date().toISOString(),
    };
  }

  const outcome = await applyOrionWebhookToRequest(pool, {
    requestId: params.requestId,
    status: 'DEVUELTO',
    auditSummary:
      patch.auditSummary ||
      `Devuelto por ${params.userEmail}: ${reason}`,
    noteAuthorUserId: params.userId,
    fileId,
    patch: {
      ...patch,
      status: 'DEVUELTO',
      returnReason: reason,
      returnedBy: params.userEmail,
      auditSummary: `Devuelto por ${params.userEmail}: ${reason}`,
    },
  });

  return {
    state: outcome.state,
    bag: outcome.bag,
    fileId: outcome.fileId,
    tasksUpdated: outcome.tasksUpdated,
    requestClosed: outcome.requestClosed,
  };
}
