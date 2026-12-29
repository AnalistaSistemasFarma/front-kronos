import 'server-only';
import { sapErrorHint } from '../purchases/sapErrorHint';
import { isSapRecordLocked, retryOnRecordLocked } from '../sap/draftWrite';
import { sapDelete, sapGet, sapPost, SapError, type SapSession } from '../sap/serviceLayer';
import { findDuplicateInvoice } from './creationGuards';
import type { InvoiceDepartment } from './department';
import { isAttachmentRefusal } from './draftPatch';
import { recordInvoiceDraft } from './drafts';

export interface CreatedDraft {
  DocEntry: number;
  DocTotal?: number;
  [field: string]: unknown;
}

/** SAP message plus what to do about it, when it is a known one (rate, posting period, item). */
export function invoiceSapError(error: SapError): string {
  if (isSapRecordLocked(error)) {
    return 'SAP tiene ocupado el registro del proveedor en este momento. Espera un minuto e intenta de nuevo.';
  }
  const message = error.friendly || error.message;
  const hint = sapErrorHint(message);
  return hint ? `${message} ${hint}` : message;
}

/**
 * POST of an invoice draft, inside the creation lock of its number:
 *  - record locked in SAP (-311): retried. SAP may have created the draft anyway, so it is looked up first. The
 *    number had no invoice when the lock was taken: one found now is this one.
 *  - attachment refused: the draft goes without it.
 */
export async function createInvoiceDraft(
  sap: SapSession,
  payload: Record<string, unknown>,
  sleepFn?: (ms: number) => Promise<void>
): Promise<CreatedDraft> {
  const post = (body: Record<string, unknown>) =>
    retryOnRecordLocked(() => sapPost<CreatedDraft>(sap, 'Drafts', body), {
      sleepFn,
      onRetry: (attempt) => console.warn(`Invoices: SAP record lock creating a draft (${sap.companyDB}), retry ${attempt}.`),
      alreadyDone: async () => {
        const found = await findDuplicateInvoice(sap, String(body.CardCode), String(body.NumAtCard));
        return found?.kind === 'draft' ? sapGet<CreatedDraft>(sap, `Drafts(${found.number})`) : null;
      },
    });
  try {
    return await post(payload);
  } catch (error) {
    const aboutAttachment = error instanceof SapError && (isAttachmentRefusal(error) || /attach/i.test(error.message));
    if (!aboutAttachment || payload.AttachmentEntry == null) throw error;
    console.warn(`Invoices: SAP refused AttachmentEntry ${String(payload.AttachmentEntry)}; retrying without it.`, error.message);
    return post({ ...payload, AttachmentEntry: undefined });
  }
}

export class CreatorRecordError extends Error {}

/**
 * Stores who created the draft. Without that record nobody could tell the creator apart and the creator could
 * authorize the own invoice, so the draft is removed from SAP when it cannot be stored.
 */
export async function recordCreatorOrUndo(
  sap: SapSession,
  companyId: number,
  docEntry: number,
  userId: string,
  department: InvoiceDepartment
): Promise<void> {
  try {
    await recordInvoiceDraft(companyId, docEntry, userId, department);
  } catch (error) {
    console.error(`Invoices: cannot record the creator of draft ${docEntry} (company ${companyId}); the draft is removed.`, error);
    try {
      await sapDelete(sap, `Drafts(${docEntry})`);
    } catch (undoError) {
      console.error(`Invoices: draft ${docEntry} (company ${companyId}) stays in SAP without its creator.`, undoError);
      throw new CreatorRecordError(
        `La factura quedó en SAP con el borrador ${docEntry}, pero no se pudo registrar quién la creó. Avisa a sistemas antes de autorizarla.`
      );
    }
    throw new CreatorRecordError('No se pudo registrar quién crea la factura. No se creó nada. Intenta de nuevo.');
  }
}
