import { SapError, sapGet, sapGetBinary, sapPatch, sapPost, type SapSession } from '../sap/serviceLayer';
import { retryOnRecordLocked } from '../sap/draftWrite';
import { todayBogota } from './drafts';
import { normalizeState } from './states';
import { brandName } from '../brand/config';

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

/** SAP Comments column limit (OPRQ/OPOR.Comments). */
const COMMENTS_MAX_LENGTH = 254;

/**
 * SAP errors that mean the draft's AttachmentEntry points to an attachment that
 * no longer exists ("Invalid attachment entry [ODRF.AtcEntry]"). The upload error
 * "a file with this name already exists" is a different problem and never matches.
 */
export function isAttachmentEntryError(message: string | null | undefined): boolean {
  const m = String(message ?? '');
  if (!m || /already exists|ya existe/i.test(m)) return false;
  return (
    /AtcEntry|AttachmentEntry|attachment entry|entrada de anexo|Attachments2/i.test(m) ||
    /(file|fichero|archivo|anexo|attachment).{0,60}(not found|cannot be found|does not exist|no existe|no se encontr|no se puede encontrar)|(no se encontr|no se puede encontrar|cannot find|could not find).{0,60}(file|fichero|archivo|anexo|attachment)/i.test(m)
  );
}

/** Visible note (Spanish, end users read SAP comments) kept within 254 characters. */
export function appendDroppedAttachmentNote(comments: unknown, attachmentEntry: number): string {
  const note = `[${brandName()}] Anexo SAP #${attachmentEntry} no disponible; se autorizo sin anexo.`;
  const base = typeof comments === 'string' ? comments.trim() : '';
  if (!base) return note;
  const room = COMMENTS_MAX_LENGTH - note.length - 1;
  if (room <= 0) return note.slice(0, COMMENTS_MAX_LENGTH);
  return `${base.length > room ? `${base.slice(0, room - 1)}…` : base} ${note}`;
}

export type AttachmentCheck = 'none' | 'valid' | 'broken' | 'unknown';

export interface DroppedAttachment {
  attachmentEntry: number;
  reason: 'attachment_not_found' | 'attachment_files_missing' | 'sap_rejected_attachment_entry';
  draftCleared: boolean;
}

export type PublishResult =
  | {
      ok: true;
      firmDocEntry: number;
      firmDocNum?: number;
      resumed: boolean;
      droppedAttachment?: DroppedAttachment;
    }
  | { ok: false; conflict: true; state: string | null; error: string };

/** Operaciones de SAP que usa la publicacion. Inyectables para tests. */
export interface PublishSap {
  getDraft: (docEntry: number) => Promise<Draft & { 'odata.etag'?: string }>;
  findFirmByMarker: (marker: string) => Promise<{ DocEntry: number; DocNum?: number } | null>;
  createFirm: (payload: ReturnType<typeof buildFirmPayload>) => Promise<{ DocEntry: number; DocNum?: number }>;
  markDraftApproved: (docEntry: number, firmDocEntry: number, etag?: string) => Promise<void>;
  setFirmSolCom: (firmDocEntry: number) => Promise<void>;
  /** Checks that Attachments2(entry) exists and at least one of its files is reachable. */
  checkAttachment: (attachmentEntry: number) => Promise<{ status: AttachmentCheck; reason?: string }>;
  /** PATCH Drafts(id) { AttachmentEntry: null }. */
  clearDraftAttachment: (docEntry: number) => Promise<void>;
}

/** Duck-typed SapError status check (robust across module instances). */
const isSapStatus = (err: unknown, pred: (status: number) => boolean) =>
  err instanceof Error && typeof (err as Partial<SapError>).status === 'number' && pred((err as SapError).status);

/** Service Layer check of an attachment entry. Inconclusive results never count as broken. */
export async function checkAttachmentEntry(
  sap: SapSession,
  attachmentEntry: number
): Promise<{ status: AttachmentCheck; reason?: string }> {
  if (!attachmentEntry || !Number.isFinite(Number(attachmentEntry)) || Number(attachmentEntry) <= 0) {
    return { status: 'none' };
  }
  let lines: Array<{ FileName?: string; FileExtension?: string }> = [];
  try {
    const att = await sapGet<{ Attachments2_Lines?: Array<{ FileName?: string; FileExtension?: string }> }>(
      sap,
      `Attachments2(${attachmentEntry})`
    );
    lines = att.Attachments2_Lines ?? [];
  } catch (err) {
    if (isSapStatus(err, (s) => s === 404)) return { status: 'broken', reason: 'attachment_not_found' };
    return { status: 'unknown', reason: 'attachment_lookup_failed' };
  }
  if (lines.length === 0) return { status: 'broken', reason: 'attachment_files_missing' };
  for (const line of lines) {
    const name = line.FileExtension ? `${line.FileName}.${line.FileExtension}` : String(line.FileName ?? '');
    try {
      await sapGetBinary(
        sap,
        `Attachments2(${attachmentEntry})/$value?filename='${encodeURIComponent(name.replace(/'/g, "''"))}'`
      );
      return { status: 'valid' };
    } catch (err) {
      // Only a Service Layer error body proves the file is missing; auth and
      // gateway failures are inconclusive and keep the attachment.
      const missing =
        isSapStatus(err, (s) => s >= 400 && ![401, 403, 502, 503, 504].includes(s)) &&
        /"error"\s*:/.test((err as SapError).detail ?? '');
      if (!missing) return { status: 'unknown', reason: 'file_probe_failed' };
    }
  }
  return { status: 'broken', reason: 'attachment_files_missing' };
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
    // -311 (customer/vendor record locked by another transaction) is retried with backoff. Before each
    // retry the firm request is looked up by its marker, so it is never created twice.
    createFirm: (payload) =>
      retryOnRecordLocked(() => sapPost<{ DocEntry: number; DocNum?: number }>(sap, 'PurchaseRequests', payload), {
        alreadyDone: async () => {
          const marker = String((payload as { U_SEND_SolCom?: unknown }).U_SEND_SolCom ?? '');
          if (!marker) return null;
          const page = await sapGet<{ value?: Array<{ DocEntry: number; DocNum?: number }> }>(
            sap,
            `PurchaseRequests?$select=DocEntry,DocNum&$filter=U_SEND_SolCom eq '${marker}'&$top=1`
          );
          return page.value?.[0] ?? null;
        },
      }),
    markDraftApproved: (docEntry, firmDocEntry, etag) =>
      sapPatch(sap, `Drafts(${docEntry})`, { U_SEND_State: 'A', U_SEND_SolCom: String(firmDocEntry) }, false, {
        ifMatch: etag,
      }),
    setFirmSolCom: (firmDocEntry) =>
      sapPatch(sap, `PurchaseRequests(${firmDocEntry})`, { U_SEND_SolCom: String(firmDocEntry) }),
    checkAttachment: (attachmentEntry) => checkAttachmentEntry(sap, attachmentEntry),
    clearDraftAttachment: (docEntry) => sapPatch(sap, `Drafts(${docEntry})`, { AttachmentEntry: null }),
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

  // Step 1, idempotent through the marker.
  const existing = await sap.findFirmByMarker(firmMarker(draftDocEntry));
  let etag = draft['odata.etag'];
  let droppedAttachment: DroppedAttachment | undefined;
  let firm = existing;

  if (!firm) {
    let payload = buildFirmPayload(draft);

    // Orphan attachment guard: a broken AttachmentEntry makes SAP reject the firm
    // document. Drop it (draft PATCH + visible note) and keep valid attachments.
    const dropAttachment = async (reason: DroppedAttachment['reason']) => {
      const attachmentEntry = Number(payload.AttachmentEntry);
      let draftCleared = false;
      try {
        await sap.clearDraftAttachment(draftDocEntry);
        draftCleared = true;
        etag = (await sap.getDraft(draftDocEntry))['odata.etag'];
      } catch {
        draftCleared = false;
      }
      payload = {
        ...payload,
        AttachmentEntry: null,
        Comments: appendDroppedAttachmentNote(payload.Comments, attachmentEntry),
      };
      droppedAttachment = { attachmentEntry, reason, draftCleared };
      console.warn('[purchases] orphan AttachmentEntry dropped on publish', {
        draftDocEntry,
        ...droppedAttachment,
        at: new Date().toISOString(),
      });
    };

    if (payload.AttachmentEntry) {
      const check = await sap.checkAttachment(Number(payload.AttachmentEntry));
      if (check.status === 'broken') {
        await dropAttachment(check.reason === 'attachment_not_found' ? 'attachment_not_found' : 'attachment_files_missing');
      }
    }

    try {
      firm = await sap.createFirm(payload);
    } catch (err) {
      const message = err instanceof SapError ? err.friendly : err instanceof Error ? err.message : String(err);
      if (!payload.AttachmentEntry || !isAttachmentEntryError(message)) throw err;
      await dropAttachment('sap_rejected_attachment_entry');
      firm = await sap.createFirm(payload);
    }
  }

  // Step 2 (with If-Match: if SAPSEND changed it meanwhile, it fails and is retried later).
  await sap.markDraftApproved(draftDocEntry, firm.DocEntry, etag);

  // Step 3, best-effort like SAPSEND: the request is already approved.
  await sap.setFirmSolCom(firm.DocEntry).catch(() => undefined);

  return {
    ok: true,
    firmDocEntry: firm.DocEntry,
    firmDocNum: firm.DocNum,
    resumed: Boolean(existing),
    ...(droppedAttachment ? { droppedAttachment } : {}),
  };
}
