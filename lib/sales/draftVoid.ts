import sql from 'mssql';
import type { SapSession } from '../sap/serviceLayer';
import { closeOfferDocuments } from './sapDocumentAction';

export interface OfferDraftRow {
  id: number;
  quotation_doc_entry: number | null;
  id_request_general: number | null;
}

/**
 * Voids an offer draft from the "my draft offers" list.
 * 1) SAP: cancels the quotation and closes the draft (skipped when SAP already closed it,
 *    so a draft left half-voided by the old 500 can be finished from the app).
 * 2) SynerLink: marks sales_offer_draft as voided and closes the request with its open tasks.
 * When SAP fails, nothing is written to the database.
 */
export async function voidOfferDraft(
  db: sql.ConnectionPool,
  session: SapSession,
  p: { row: OfferDraftRow; draftDocEntry: number; reason: string; sapAlreadyClosed?: boolean }
): Promise<void> {
  if (!p.sapAlreadyClosed) {
    await closeOfferDocuments(session, { draftDocEntry: p.draftDocEntry, quotationDocEntry: p.row.quotation_doc_entry });
  }
  await db.request().input('id', sql.Int, p.row.id).query(
    `UPDATE dbo.sales_offer_draft SET status = N'anulado', updated_at = sysutcdatetime() WHERE id = @id;`
  );
  if (p.row.id_request_general) {
    const resolution = `Oferta anulada en borrador${p.reason ? `: ${p.reason}` : ''}.`;
    await db.request().input('r', sql.Int, p.row.id_request_general).input('m', sql.NVarChar(sql.MAX), resolution).query(
      `UPDATE requests_general SET status_req = 3, resolution = @m, date_resolution = GETDATE() WHERE id = @r;
       UPDATE task_request_general SET id_status = 3 WHERE id_request_general = @r AND id_status = 4;`
    );
  }
}
