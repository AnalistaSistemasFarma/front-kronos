import 'server-only';
import { isAttachmentEntryError } from '../purchases/publish';
import { retryOnRecordLocked } from '../sap/draftWrite';
import { sapPatch, SapError, type SapSession } from '../sap/serviceLayer';

/** SAP refused a write because of the attachment of the document, not because of the data sent. */
export function isAttachmentRefusal(error: unknown): boolean {
  return error instanceof SapError && isAttachmentEntryError(error.friendly);
}

/**
 * PATCH of an invoice draft. SAP refuses ANY change of a draft whose AttachmentEntry points to an attachment it
 * cannot find. Only then the change is sent again with AttachmentEntry null; a valid attachment is never removed.
 * Same If-Match in all: a refused write changed nothing. A record lock of SAP (-311) is retried.
 */
export async function patchInvoiceDraft(
  sap: SapSession,
  docEntry: number,
  draft: Record<string, unknown>,
  patch: Record<string, unknown>,
  sleepFn?: (ms: number) => Promise<void>
): Promise<{ attachmentCleared: boolean }> {
  const path = `Drafts(${docEntry})`;
  const opts = { ifMatch: draft['odata.etag'] as string | undefined };
  const send = (body: Record<string, unknown>) =>
    retryOnRecordLocked(() => sapPatch(sap, path, body, false, opts), { sleepFn });
  try {
    await send(patch);
    return { attachmentCleared: false };
  } catch (error) {
    if (draft.AttachmentEntry == null || !isAttachmentRefusal(error)) throw error;
    console.warn(
      `Invoices: SAP cannot find attachment ${String(draft.AttachmentEntry)} of draft ${docEntry} (${sap.companyDB}); it is cleared to save the change.`,
      (error as SapError).friendly
    );
    await send({ ...patch, AttachmentEntry: null });
    return { attachmentCleared: true };
  }
}
