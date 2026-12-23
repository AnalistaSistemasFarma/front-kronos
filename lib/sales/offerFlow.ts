import sql from 'mssql';
import sqlConfig from '../../dbconfig.js';
import { createGeneralRequest } from '../requests-general/createGeneralRequest';
import { PROCESS_BLOCKED_STATUS, type ProcessBlockView } from '../requests-general/processBlock';
import { activeProcessBlock } from '../requests-general/processBlockQuery';
import { fireAndForgetNotification } from '../notificationEvents';
import { runSapExecutors } from '../workflow-sap/engine';
import { withStep } from '../workflow-sap/executionLog';
import { offerSubject } from './offer';

/**
 * Pasa una oferta (cotización + borrador ya creados en SAP) al flujo «Oferta de venta»:
 * crea la solicitud, el enlace sales_authorization y arranca las Tareas SAP. Lo usan la
 * creación directa (interruptor «Enviar a autorización») y «Mis ofertas en borrador».
 */
/** Estado «En Borrador» de requests_general (status_case 6): ya no se usa al crear (ver REQUEST_OPEN_STATUS),
 *  pero se acepta al enviar las solicitudes que quedaron así antes del 2026-11-09. */
export const REQUEST_DRAFT_STATUS = 6;
/** La solicitud de una oferta en borrador queda «Abierta» desde que se crea, para que la tomen los reportes y
 *  el dashboard mientras dure el proceso (reunión del 2026-11-06). El borrador se distingue por sales_offer_draft. */
export const REQUEST_OPEN_STATUS = 1;

type DraftLike = { DocEntry: number; DocTotal?: number; CardCode?: string; CardName?: string; Comments?: string; NumAtCard?: string | null; DocumentLines?: { ItemDescription?: string; ItemCode?: string }[] };

/** Asunto «OV - cliente - NIT - OC del cliente» (sin OC, la primera línea) y descripción de la solicitud. */
export function requestTexts(d: DraftLike) {
  const first = d.DocumentLines?.[0];
  return {
    subject: offerSubject(d.CardName, d.CardCode, first?.ItemDescription ?? first?.ItemCode, d.NumAtCard),
    descripcion: `${String(d.Comments ?? '').slice(0, 800)}${d.DocTotal != null ? ` · Total ${Number(d.DocTotal).toLocaleString('es-CO')}` : ''}`.trim(),
  };
}

/** Crea la solicitud de la oferta con el flujo «Oferta de venta» (sus tareas quedan creadas; el flujo
 *  no arranca hasta que se llamen las Tareas SAP con el enlace).
 *  Temporary block: saving a draft is allowed and startOfferFlow checks before sending, so it is not checked here. */
export async function createOfferRequest(companyId: number, userId: string, processId: number, d: DraftLike): Promise<number> {
  const t = requestTexts(d);
  const { id_request } = await createGeneralRequest({
    company: companyId,
    subject: t.subject,
    descripcion: t.descripcion,
    process: processId,
    createdby: userId,
    url: `/process/sales?companyId=${companyId}&docEntry=${d.DocEntry}`,
    formValues: [],
    allowBlocked: true,
  });
  return id_request;
}

/** Proceso «Oferta de venta» de la empresa (0 si no está configurado). */
export async function offerProcessOf(companyId: number): Promise<number> {
  const pool = await sql.connect(sqlConfig);
  const cfg = await pool.request().input('c', sql.Int, companyId).query(
    `SELECT TOP 1 id_process_category_oferta AS p FROM dbo.sales_company_config WHERE id_company = @c AND activo = 1;`
  );
  return Number(cfg.recordset[0]?.p ?? 0);
}

/** Temporary block of the company's offer flow (null = open or not configured). */
export async function offerFlowBlock(companyId: number): Promise<ProcessBlockView | null> {
  const processId = await offerProcessOf(companyId);
  return processId ? activeProcessBlock(await sql.connect(sqlConfig), processId) : null;
}

/**
 * Oferta guardada en borrador: crea su solicitud en «En Borrador» (aparece en Mis solicitudes) sin
 * arrancar el flujo. Devuelve el id de la solicitud.
 */
export async function createDraftOfferRequest(companyId: number, userId: string, d: DraftLike): Promise<number | null> {
  const processId = await offerProcessOf(companyId);
  if (!processId) return null;
  const idRequest = await createOfferRequest(companyId, userId, processId, d);
  const pool = await sql.connect(sqlConfig);
  await pool.request().input('id', sql.Int, idRequest).query(`UPDATE requests_general SET status_req = ${REQUEST_OPEN_STATUS} WHERE id = @id;`);
  return idRequest;
}

export async function startOfferFlow(p: {
  companyId: number;
  userId: string;
  draft: DraftLike;
  quotationDocEntry?: number | null;
  linesCount?: number;
  /** Solicitud ya creada para la oferta en borrador: se reutiliza. */
  existingRequestId?: number | null;
  /** Flujo a usar (p. ej. «Pedido directo»); por defecto el de oferta de la empresa. */
  processId?: number | null;
  /** The caller already checked the temporary block before writing in SAP: do not refuse halfway. */
  blockChecked?: boolean;
}): Promise<{ ok: true; idRequest: number } | { ok: false; status: number; error: string }> {
  const pool = await sql.connect(sqlConfig);
  const cfg = await pool.request().input('c', sql.Int, p.companyId).query(
    `SELECT TOP 1 id_process_category_oferta AS p FROM dbo.sales_company_config WHERE id_company = @c AND activo = 1;`
  );
  const processId = Number(p.processId || cfg.recordset[0]?.p || 0);
  if (!processId) return { ok: false, status: 422, error: 'La empresa no tiene configurado el flujo de oferta de venta.' };
  if (!p.blockChecked) {
    const block = await activeProcessBlock(pool, processId);
    if (block) return { ok: false, status: PROCESS_BLOCKED_STATUS, error: block.message };
  }
  const live = await pool.request().input('c', sql.Int, p.companyId).input('d', sql.Int, p.draft.DocEntry).query(
    `SELECT TOP 1 1 AS x FROM dbo.sales_authorization WHERE id_company = @c AND doc_entry = @d AND status IN (N'pending', N'publishing', N'publish_error', N'approved');`
  );
  if (live.recordset.length) return { ok: false, status: 409, error: 'Esta oferta ya está en un flujo.' };

  const d = p.draft;
  let idRequest: number;
  if (p.existingRequestId) {
    // La solicitud ya existe en «En Borrador»: se actualiza el asunto (pudieron cambiar las líneas) y se abre.
    idRequest = p.existingRequestId;
    const t = requestTexts(d);
    await pool.request().input('id', sql.Int, idRequest).input('s', sql.NVarChar(254), t.subject).input('d', sql.NVarChar(sql.MAX), t.descripcion)
      .query(`UPDATE requests_general SET status_req = ${REQUEST_OPEN_STATUS}, subject_request = @s, description = @d WHERE id = @id AND status_req IN (${REQUEST_OPEN_STATUS}, ${REQUEST_DRAFT_STATUS});`);
  } else {
    idRequest = await createOfferRequest(p.companyId, p.userId, processId, d);
  }
  try {
    await pool
      .request()
      .input('c', sql.Int, p.companyId)
      .input('d', sql.Int, d.DocEntry)
      .input('r', sql.Int, idRequest)
      .input('u', sql.NVarChar(50), p.userId)
      .query(`INSERT INTO dbo.sales_authorization (id_company, doc_entry, id_request_general, etapa, status, created_by)
              VALUES (@c, @d, @r, N'oferta', N'pending', @u);`);
  } catch {
    await pool.request().input('id', sql.Int, idRequest).query(`UPDATE requests_general SET status_req = 3 WHERE id = @id;
      UPDATE task_request_general SET id_status = 3 WHERE id_request_general = @id AND id_status = 4;`);
    return { ok: false, status: 409, error: 'Esta oferta ya está en un flujo.' };
  }
  await pool.request().input('c', sql.Int, p.companyId).input('d', sql.Int, d.DocEntry).input('r', sql.Int, idRequest).query(
    `UPDATE dbo.sales_offer_draft SET status = N'enviado', id_request_general = @r, updated_at = sysutcdatetime() WHERE id_company = @c AND doc_entry = @d AND status = N'borrador';`
  ).catch(() => undefined);
  await withStep(
    { idRequest, stepKind: 'sap', stepName: 'Crear oferta en SAP', actionKey: 'sales.create_offer', triggerEvent: 'on_execute', triggeredBy: 'user', idUser: p.userId, idCompany: p.companyId, sapEntity: 'Quotations/Drafts', requestSummary: { cliente: d.CardCode, lineas: p.linesCount ?? d.DocumentLines?.length ?? null } },
    async () => d,
    () => ({ status: 'ok', sapDocEntry: d.DocEntry, responseSummary: { cotizacion: p.quotationDocEntry ?? null, borrador: d.DocEntry } })
  );
  fireAndForgetNotification(runSapExecutors(idRequest, 'user'));
  return { ok: true, idRequest };
}
