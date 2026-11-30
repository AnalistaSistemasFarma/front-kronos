import { SapError, sapGet, sapPatch, sapPost, type SapSession } from '../sap/serviceLayer';
import { todayBogota } from './drafts';
import { normalizeState } from './states';

/**
 * Publicacion de la solicitud en FIRME (PurchaseRequests) al aprobar un borrador.
 * Replica useAuthorizePurchaseRequest.jsx:48-139 de SAPSEND, con los mismos
 * tres pasos y el mismo resultado visible en SAPSEND:
 *   1) POST PurchaseRequests (copia del Draft)
 *   2) PATCH Drafts(id)          { U_SEND_State: 'A', U_SEND_SolCom: <DocEntry firme> }
 *   3) PATCH PurchaseRequests(n) { U_SEND_SolCom: <su propio DocEntry> }
 *
 * Diferencia deliberada: en SAPSEND, si el paso 2 fallaba quedaba una firme
 * huerfana y un reintento creaba otra. Aqui la firme nace con la marca
 * U_SEND_SolCom = 'D<DocEntry del borrador>' y cada ejecucion reanuda desde donde
 * quedo, asi que reintentar nunca duplica.
 *
 * Missing attachment: sometimes the draft points to an AttachmentEntry whose record
 * or file is no longer in the SAP repository, and SAP rejects the firm document.
 * The attachment is checked first; if it is missing (or SAP rejects the firm
 * because of it), the draft's AttachmentEntry is set to null and the firm is
 * created without it, only once. A valid attachment is never touched.
 */

/** Marca temporal que enlaza la firme con su borrador hasta el paso 3. */
export function firmMarker(draftDocEntry: number): string {
  return `D${draftDocEntry}`;
}

type Draft = Record<string, unknown> & { DocEntry: number; DocumentLines?: Record<string, unknown>[] };

/** Payload del POST PurchaseRequests (igual a SAPSEND, l.69-88) con la marca de idempotencia. */
export function buildFirmPayload(draft: Draft, today: string = todayBogota()) {
  const lines = draft.DocumentLines ?? [];
  return {
    Comments: draft.Comments,
    U_SEND_Ane: draft.U_SEND_Ane,
    DocDueDate: draft.DocDate,
    DocDate: today,
    RequriedDate: today,
    U_SEND_UserId: draft.U_SEND_UserId,
    U_SEND_UserName: draft.U_SEND_UserName,
    U_SEND_Dep: draft.U_SEND_Dep,
    U_SEND_UserEmail: draft.U_SEND_UserEmail,
    U_SEND_SolCom: firmMarker(draft.DocEntry),
    RequesterName: draft.RequesterName,
    DocCurrency: draft.DocCurrency,
    AttachmentEntry: draft.AttachmentEntry,
    DocumentLines: lines.map((l) => ({ ...l, RequiredDate: l.RequiredDate || today })),
  };
}

export type PublishResult =
  | { ok: true; firmDocEntry: number; firmDocNum?: number; resumed: boolean; attachmentDropped?: number }
  | { ok: false; conflict: true; state: string | null; error: string };

/** Operaciones de SAP que usa la publicacion. Inyectables para tests. */
export interface PublishSap {
  getDraft: (docEntry: number) => Promise<Draft & { 'odata.etag'?: string }>;
  findFirmByMarker: (marker: string) => Promise<{ DocEntry: number; DocNum?: number } | null>;
  createFirm: (payload: ReturnType<typeof buildFirmPayload>) => Promise<{ DocEntry: number; DocNum?: number }>;
  markDraftApproved: (docEntry: number, firmDocEntry: number, etag?: string) => Promise<void>;
  setFirmSolCom: (firmDocEntry: number) => Promise<void>;
  /** True if the attachment exists in SAP and has at least one file. */
  attachmentExists: (attachmentEntry: number) => Promise<boolean>;
  /** Sets the draft's AttachmentEntry to null. */
  clearDraftAttachment: (docEntry: number, etag?: string) => Promise<void>;
}

/** Did SAP reject the firm document because of the attachment? */
export function isAttachmentError(error: unknown): boolean {
  const message = error instanceof SapError ? `${error.friendly} ${error.message}` : String((error as Error)?.message ?? '');
  return /attach/i.test(message);
}

export function publishSap(sap: SapSession): PublishSap {
  return {
    getDraft: (docEntry) => sapGet(sap, `Drafts(${docEntry})`),
    findFirmByMarker: async (marker) => {
      const page = await sapGet<{ value?: Array<{ DocEntry: number; DocNum?: number }> }>(
        sap,
        `PurchaseRequests?$select=DocEntry,DocNum&$filter=U_SEND_SolCom eq '${marker}'&$top=1`
      );
      return page.value?.[0] ?? null;
    },
    createFirm: (payload) => sapPost(sap, 'PurchaseRequests', payload),
    markDraftApproved: (docEntry, firmDocEntry, etag) =>
      sapPatch(sap, `Drafts(${docEntry})`, { U_SEND_State: 'A', U_SEND_SolCom: String(firmDocEntry) }, false, {
        ifMatch: etag,
      }),
    setFirmSolCom: (firmDocEntry) =>
      sapPatch(sap, `PurchaseRequests(${firmDocEntry})`, { U_SEND_SolCom: String(firmDocEntry) }),
    attachmentExists: async (attachmentEntry) => {
      try {
        const att = await sapGet<{ Attachments2_Lines?: unknown[] }>(sap, `Attachments2(${attachmentEntry})`);
        return (att.Attachments2_Lines ?? []).length > 0;
      } catch (error) {
        if (error instanceof SapError && error.status === 404) return false;
        throw error;
      }
    },
    clearDraftAttachment: (docEntry, etag) =>
      sapPatch(sap, `Drafts(${docEntry})`, { AttachmentEntry: null }, false, { ifMatch: etag }),
  };
}

/**
 * Publica (o termina de publicar) la firme de un borrador aprobado. Idempotente.
 * Exige que el borrador este en LA (o ya en A con su firme). Cualquier otro
 * estado -> conflicto sin tocar nada (p. ej. alguien lo rechazo en SAPSEND).
 */
export async function publishApprovedDraft(sap: PublishSap, draftDocEntry: number): Promise<PublishResult> {
  const draft = await sap.getDraft(draftDocEntry);
  const state = normalizeState(draft.U_SEND_State);
  const solCom = String(draft.U_SEND_SolCom ?? '').trim();

  // Ya publicada (por nosotros o por SAPSEND): solo asegurar el paso 3.
  if (state === 'A' && /^\d+$/.test(solCom)) {
    const firmDocEntry = Number(solCom);
    await sap.setFirmSolCom(firmDocEntry).catch(() => undefined);
    return { ok: true, firmDocEntry, resumed: true };
  }
  if (state !== 'LA') {
    return {
      ok: false,
      conflict: true,
      state,
      error: `El borrador ya no esta por autorizar (estado actual: ${state ?? 'sin estado'}). No se publico.`,
    };
  }

  // Paso 1, idempotente por la marca.
  const existing = await sap.findFirmByMarker(firmMarker(draftDocEntry));
  let current = draft;
  let attachmentDropped: number | undefined;
  const attachmentEntry = Number(draft.AttachmentEntry) || 0;
  // Drop the missing attachment from the draft and re-read its ETag for step 2.
  const dropAttachment = async () => {
    await sap.clearDraftAttachment(draftDocEntry, current['odata.etag']);
    attachmentDropped = attachmentEntry;
    current = await sap.getDraft(draftDocEntry);
  };

  let firm = existing;
  if (!firm) {
    if (attachmentEntry && !(await sap.attachmentExists(attachmentEntry))) await dropAttachment();
    try {
      firm = await sap.createFirm(buildFirmPayload(current));
    } catch (error) {
      if (!attachmentEntry || attachmentDropped || !isAttachmentError(error)) throw error;
      await dropAttachment();
      firm = await sap.createFirm(buildFirmPayload(current));
    }
  }

  // Paso 2 (con If-Match: si cambio en SAPSEND entretanto, falla y se reintenta luego).
  await sap.markDraftApproved(draftDocEntry, firm.DocEntry, current['odata.etag']);

  // Paso 3, best-effort como en SAPSEND: la solicitud ya quedo aprobada.
  await sap.setFirmSolCom(firm.DocEntry).catch(() => undefined);

  return {
    ok: true,
    firmDocEntry: firm.DocEntry,
    firmDocNum: firm.DocNum,
    resumed: Boolean(existing),
    ...(attachmentDropped ? { attachmentDropped } : {}),
  };
}
