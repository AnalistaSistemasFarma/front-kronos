import { sapPostText, SapError, type SapSession } from '../sap/serviceLayer';

export type SapDocumentEntity = 'Drafts' | 'Quotations' | 'Orders';
export type SapDocumentActionName = 'Close' | 'Cancel' | 'Reopen';

/**
 * Runs a Service Layer document action (`Drafts(1)/Close`, `Quotations(1)/Cancel`, ...).
 * SAP answers these actions with 204 No Content, so the body must never be parsed as JSON:
 * `sapPost` did `response.json()` on the empty body and turned a successful close into a
 * SyntaxError (HTTP 500 in the app while SAP had already closed the document).
 * A real SAP error still throws `SapError`.
 */
export async function sapDocumentAction(
  session: SapSession,
  entity: SapDocumentEntity,
  docEntry: number,
  action: SapDocumentActionName
): Promise<void> {
  const entry = Number(docEntry);
  if (!Number.isInteger(entry) || entry <= 0) throw new Error(`Invalid DocEntry for ${entity}/${action}: ${docEntry}`);
  await sapPostText(session, `${entity}(${entry})/${action}`, {});
}

/**
 * Cancels the linked quotation (best effort: a SAP error such as "already closed" is ignored)
 * and closes the offer draft. Any non-SAP error is rethrown.
 */
export async function closeOfferDocuments(
  session: SapSession,
  docs: { draftDocEntry: number; quotationDocEntry?: number | null }
): Promise<void> {
  if (docs.quotationDocEntry) {
    await sapDocumentAction(session, 'Quotations', docs.quotationDocEntry, 'Cancel').catch((e: unknown) => {
      if (!(e instanceof SapError)) throw e;
    });
  }
  await sapDocumentAction(session, 'Drafts', docs.draftDocEntry, 'Close');
}
