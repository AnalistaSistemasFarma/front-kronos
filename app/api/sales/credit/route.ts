import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import sql from 'mssql';
import sqlConfig from '../../../../dbconfig.js';
import { authOptions } from '../../auth/[...nextauth]/route';
import { companySap } from '../../../../lib/purchases/authorization';
import { canReadLinkedSale } from '../../../../lib/sales/requestAccess';
import { rulesFor } from '../../../../lib/sales/flow';
import { aging, analyzeCredit, toOpenInvoices } from '../../../../lib/sales/credit';
import { overdueProfile, paymentBehavior, toOpenCreditNotes, toPaymentRow, yearStart, type InvoiceDates } from '../../../../lib/sales/paymentBehavior';
import { sapGet, sapGetAll, sapLogout, SapError, type SapSession } from '../../../../lib/sap/serviceLayer';
import { NO_SALE_ACCESS_MESSAGE } from '../../../../lib/sales/directOrder';

/**
 * Payment behavior of the customer (current year): collections, real days to pay and open credit notes. Read in
 * bulk; a failure here never hides the credit panel (it returns paymentError instead).
 */
async function readPaymentBehavior(sap: SapSession, card: string, today: string, payTermsCode: unknown) {
  const from = yearStart(today);
  const raw = await sapGetAll<Record<string, unknown>>(
    sap,
    `IncomingPayments?$select=DocEntry,DocNum,DocDate,CashSum,TransferSum,PaymentChecks,PaymentInvoices&$filter=CardCode eq '${card}' and Cancelled eq 'tNO' and DocDate ge '${from}'`,
    { pageSize: 100, cap: 1500 }
  );
  const payments = raw.map(toPaymentRow);
  const entries = [...new Set(payments.flatMap((p) => p.invoices.map((i) => i.docEntry)))];
  const dates = new Map<number, InvoiceDates>();
  for (let i = 0; i < entries.length; i += 20) {
    const part = entries.slice(i, i + 20).map((e) => `DocEntry eq ${e}`).join(' or ');
    const r = await sapGet<{ value?: Record<string, unknown>[] }>(sap, `Invoices?$select=DocEntry,DocDate,DocDueDate&$filter=${part}`, { Prefer: 'odata.maxpagesize=40' });
    for (const x of r.value ?? []) dates.set(Number(x.DocEntry), { docDate: String(x.DocDate ?? '').slice(0, 10), dueDate: String(x.DocDueDate ?? '').slice(0, 10) });
  }
  const notes = await sapGetAll<Record<string, unknown>>(
    sap,
    `CreditNotes?$select=DocNum,DocDate,DocTotal,PaidToDate,Comments&$filter=CardCode eq '${card}' and DocumentStatus eq 'bost_Open'`,
    { cap: 500 }
  );
  let terms: string | null = null;
  if (payTermsCode != null && payTermsCode !== '') {
    const t = await sapGet<{ PaymentTermsGroupName?: string }>(sap, `PaymentTermsTypes(${Number(payTermsCode)})?$select=PaymentTermsGroupName`).catch(() => null);
    terms = t?.PaymentTermsGroupName ?? null;
  }
  return { ...paymentBehavior(payments, dates, from, today), paymentTerms: terms, openCreditNotes: toOpenCreditNotes(notes) };
}

/**
 * Cupo y cartera por edades del cliente de la oferta enlazada a una solicitud, para que
 * cartera decida el extracupo con datos (Nicolás Rivera, 2026-11-03). Datos de SAP del
 * momento. GET ?requestId=N -> { credit, aging, invoices } o { sale: null }.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const requestId = Number(new URL(request.url).searchParams.get('requestId'));
    if (!requestId) return NextResponse.json({ sale: null });
    const pool = await sql.connect(sqlConfig);
    const r = await pool.request().input('r', sql.Int, requestId).query(
      `SELECT TOP 1 id_company, doc_entry FROM dbo.sales_authorization WHERE id_request_general = @r
       IF @@ROWCOUNT = 0
         -- Oferta guardada en borrador (sin flujo todavía): su solicitud está En Borrador.
         SELECT TOP 1 id_company, doc_entry FROM dbo.sales_offer_draft WHERE id_request_general = @r AND status = N'borrador';`
    );
    const sets = (r.recordsets as unknown as Record<string, unknown>[][]) ?? [];
    const link = (sets.find((x) => x.length) ?? [])[0] as { id_company: number; doc_entry: number; status: string; order_doc_entry: number | null; error: string | null } | undefined;
    if (!link) return NextResponse.json({ sale: null });
    if (!(await canReadLinkedSale(session.user.email, requestId, link.id_company))) {
      return NextResponse.json({ error: NO_SALE_ACCESS_MESSAGE }, { status: 403 });
    }
    const rules = await rulesFor(link.id_company);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
    const sap = await companySap(link.id_company);
    try {
      const draft = await sapGet<{ CardCode: string; CardName?: string; DocTotal?: number }>(sap, `Drafts(${link.doc_entry})?$select=CardCode,CardName,DocTotal`);
      const card = String(draft.CardCode).replace(/'/g, "''");
      const bp = await sapGet<Record<string, number>>(
        sap,
        `BusinessPartners('${encodeURIComponent(card)}')?$select=CreditLimit,CurrentAccountBalance,OpenDeliveryNotesBalance,OpenOrdersBalance,PayTermsGrpCode`
      );
      let otras = 0;
      if (rules.estadosSumaCupo.length) {
        const states = rules.estadosSumaCupo.map((s) => `U_SEND_State eq '${s}'`).join(' or ');
        const rows = await sapGetAll<{ DocEntry: number; DocTotal: number }>(
          sap,
          `Drafts?$select=DocEntry,DocTotal&$filter=CardCode eq '${card}' and DocObjectCode eq 'oOrders' and DocumentStatus eq 'bost_Open' and (${states})`,
          { cap: 2000 }
        );
        otras = rows.filter((x) => Number(x.DocEntry) !== Number(link.doc_entry)).reduce((a, x) => a + Number(x.DocTotal ?? 0), 0);
      }
      const credit = analyzeCredit({
        creditLimit: Number(bp.CreditLimit ?? 0),
        pctTolerancia: rules.pctToleranciaCupo,
        saldo: Number(bp.CurrentAccountBalance ?? 0),
        entregasAbiertas: Number(bp.OpenDeliveryNotesBalance ?? 0),
        pedidosAbiertos: Number(bp.OpenOrdersBalance ?? 0),
        otrasOfertas: otras,
        estaOferta: Number(draft.DocTotal ?? 0),
      });
      const invRows = await sapGetAll<Record<string, unknown>>(
        sap,
        `Invoices?$select=DocNum,DocDate,DocDueDate,DocTotal,PaidToDate&$filter=CardCode eq '${card}' and DocumentStatus eq 'bost_Open'`,
        { cap: 5000 }
      );
      const invoices = toOpenInvoices(invRows, today);
      let payments: Awaited<ReturnType<typeof readPaymentBehavior>> | null = null;
      let paymentError: string | null = null;
      try {
        payments = await readPaymentBehavior(sap, card, today, (bp as Record<string, unknown>).PayTermsGrpCode);
      } catch (e) {
        paymentError = e instanceof SapError ? e.friendly : 'No se pudo leer el comportamiento de pago en SAP.';
        console.warn('[sales] payment behavior not available', (e as Error).message);
      }
      return NextResponse.json(
        {
          cardCode: draft.CardCode, cardName: draft.CardName, today, credit, aging: aging(invoices), invoices: invoices.slice(0, 100), invoiceCount: invoices.length,
          overdue: overdueProfile(invoices), payments, paymentError,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) {
      console.warn('[sales] credit panel not available', error.status, error.message);
      // 401 here is the SAP session, not the session of the user.
      if (error.status === 401) {
        return NextResponse.json({ error: 'SAP cerró la conexión antes de terminar la consulta. Pulse Reintentar para volver a consultar.' }, { status: 502 });
      }
      return NextResponse.json({ error: error.friendly }, { status: error.status });
    }
    console.error('Error consultando cupo y cartera de la oferta:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
