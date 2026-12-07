import sql from 'mssql';
import sqlConfig from '../../dbconfig.js';
import { sapGet, type SapSession } from '../sap/serviceLayer';
import { rulesFor } from './flow';
import { offerCredit, offerTrace, toLogLine, toLogRow } from './offerLogs';
import { quotationOf } from './relations';

/**
 * Read-only view of a sales offer (SAPSEND ModalViewQuotation), shared by the «Logs Proceso Ventas» and «Ofertas de
 * Ventas» boards. The offer is the draft (Drafts oOrders) or, for the backorder and «all offers» lists, the quotation
 * (Quotations). Server only (SAP and KRONOSDB reads).
 */
export type OfferEntity = 'Drafts' | 'Quotations';

/** SynerLink request of an offer draft (flow or saved draft), if any. */
export async function requestOfDraft(companyId: number, docEntry: number): Promise<number | null> {
  const pool = await sql.connect(sqlConfig);
  const r = await pool.request().input('c', sql.Int, companyId).input('d', sql.Int, docEntry).query(
    `SELECT TOP 1 id_request_general FROM dbo.sales_authorization WHERE id_company = @c AND doc_entry = @d
     IF @@ROWCOUNT = 0
       SELECT TOP 1 id_request_general FROM dbo.sales_offer_draft WHERE id_company = @c AND doc_entry = @d;`
  );
  const sets = (r.recordsets as unknown as Record<string, unknown>[][]) ?? [];
  const row = (sets.find((x) => x.length) ?? [])[0];
  return row?.id_request_general ? Number(row.id_request_general) : null;
}

/** SynerLink request of a quotation (through the offer draft that has it as base), if any. */
async function requestOfQuotation(companyId: number, quotationEntry: number): Promise<number | null> {
  const pool = await sql.connect(sqlConfig);
  const r = await pool.request().input('c', sql.Int, companyId).input('q', sql.Int, quotationEntry).query(
    `SELECT TOP 1 a.id_request_general FROM dbo.sales_authorization a
       INNER JOIN dbo.sales_offer_draft d ON d.id_company = a.id_company AND d.doc_entry = a.doc_entry
       WHERE a.id_company = @c AND d.quotation_doc_entry = @q
     IF @@ROWCOUNT = 0
       SELECT TOP 1 id_request_general FROM dbo.sales_offer_draft WHERE id_company = @c AND quotation_doc_entry = @q;`
  );
  const sets = (r.recordsets as unknown as Record<string, unknown>[][]) ?? [];
  const row = (sets.find((x) => x.length) ?? [])[0];
  return row?.id_request_general ? Number(row.id_request_general) : null;
}

export async function offerView(sap: SapSession, companyId: number, entity: OfferEntity, docEntry: number) {
  const d = await sapGet<Record<string, unknown> & { DocumentLines?: Record<string, unknown>[] }>(sap, `${entity}(${docEntry})`);
  if (entity === 'Drafts' && d.DocObjectCode !== 'oOrders') return null;
  const qEntry = entity === 'Quotations' ? docEntry : quotationOf(d) ?? (Number(d.U_SEND_Quotation) || null);
  const [q, bp, rules, requestId] = await Promise.all([
    entity === 'Drafts' && qEntry ? sapGet<{ DocNum?: number }>(sap, `Quotations(${qEntry})?$select=DocNum`).catch(() => null) : Promise.resolve(null),
    sapGet<Record<string, unknown>>(
      sap, `BusinessPartners('${encodeURIComponent(String(d.CardCode ?? '').replace(/'/g, "''"))}')?$select=CreditLimit,CurrentAccountBalance,OpenDeliveryNotesBalance,OpenOrdersBalance`
    ).catch(() => null),
    rulesFor(companyId),
    (entity === 'Drafts' ? requestOfDraft(companyId, docEntry) : requestOfQuotation(companyId, docEntry)).catch(() => null),
  ]);
  const row = toLogRow(d);
  return {
    entity,
    offer: {
      ...row,
      address: String(d.Address2 || d.Address || ''),
      comments: String(d.Comments ?? ''),
      interComments: String(d.U_SEND_InterComments ?? ''),
      vat: Number(d.VatSum ?? 0),
    },
    lines: (d.DocumentLines ?? []).map(toLogLine),
    trace: offerTrace(d),
    credit: bp ? offerCredit(bp, row.total, rules.pctToleranciaCupo) : null,
    quotationNum: entity === 'Quotations' ? Number(d.DocNum ?? docEntry) : q?.DocNum ?? qEntry,
    requestId,
  };
}
