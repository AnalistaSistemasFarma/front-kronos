import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import sql from 'mssql';
import sqlConfig from '../../../../dbconfig.js';
import { authOptions } from '../../auth/[...nextauth]/route';
import { getSalesLogsAccess, isReady } from '../../../../lib/sales/access';
import { rulesFor } from '../../../../lib/sales/flow';
import {
  LOG_ROW_FIELDS, LOG_STATES, LOGS_PAGE, logsFilter, logsPath, offerCredit, offerTrace, toLogLine, toLogRow, type LogFilters, type LogStatusFilter,
} from '../../../../lib/sales/offerLogs';
import { quotationOf } from '../../../../lib/sales/relations';
import { existingSendFields, pickExisting } from '../../../../lib/sales/sendFields';
import { sapGet, sapLogin, sapLogout, SapError, type SapSession } from '../../../../lib/sap/serviceLayer';

/**
 * «Logs Proceso Ventas» board (SAPSEND /process/sells/logsells): sales offers with the trace of each stage.
 *  GET ?companies=1                                   -> { companies } (without credentials)
 *  GET ?companyId&q&from&to&status&page               -> { rows, hasMore }
 *  GET ?companyId&summary=1                           -> { summary: { [state]: count } } (open offers per state)
 *  GET ?companyId&docEntry=N                          -> { offer, lines, trace, credit, quotationNum, requestId }
 * Access: «Logs Proceso Ventas» or any sales offers permission in the company. Read only.
 */
const STATUSES: LogStatusFilter[] = ['abiertas', 'todas', 'cerradas', ...LOG_STATES];

/** SynerLink request of an offer draft (flow or saved draft), if any. */
async function requestOf(companyId: number, docEntry: number): Promise<number | null> {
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

async function detail(sap: SapSession, companyId: number, docEntry: number) {
  const d = await sapGet<Record<string, unknown> & { DocumentLines?: Record<string, unknown>[] }>(sap, `Drafts(${docEntry})`);
  if (d.DocObjectCode !== 'oOrders') return null;
  const qEntry = quotationOf(d) ?? (Number(d.U_SEND_Quotation) || null);
  const [q, bp, rules, requestId] = await Promise.all([
    qEntry ? sapGet<{ DocNum?: number }>(sap, `Quotations(${qEntry})?$select=DocNum`).catch(() => null) : Promise.resolve(null),
    sapGet<Record<string, unknown>>(
      sap, `BusinessPartners('${encodeURIComponent(String(d.CardCode ?? '').replace(/'/g, "''"))}')?$select=CreditLimit,CurrentAccountBalance,OpenDeliveryNotesBalance,OpenOrdersBalance`
    ).catch(() => null),
    rulesFor(companyId),
    requestOf(companyId, docEntry),
  ]);
  const row = toLogRow(d);
  return {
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
    quotationNum: q?.DocNum ?? qEntry,
    requestId,
  };
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const sp = new URL(request.url).searchParams;
    const access = await getSalesLogsAccess(session.user.email);
    if (sp.get('companies') === '1') {
      return NextResponse.json({ companies: access.map((x) => ({ idCompany: x.idCompany, companyName: x.companyName, ready: isReady(x) })) });
    }
    const companyId = Number(sp.get('companyId'));
    if (!companyId) return NextResponse.json({ error: 'Falta companyId' }, { status: 400 });
    const a = access.find((x) => x.idCompany === companyId && isReady(x));
    if (!a?.endpoint) return NextResponse.json({ error: 'Sin acceso a los logs del proceso de ventas de esta empresa.' }, { status: 403 });
    const sap = await sapLogin(a.endpoint);
    try {
      const docEntry = Number(sp.get('docEntry'));
      if (docEntry) {
        const out = await detail(sap, companyId, docEntry);
        if (!out) return NextResponse.json({ error: 'El documento no es una oferta de venta.' }, { status: 404 });
        return NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } });
      }
      if (sp.get('summary') === '1') {
        const counts = await Promise.all(
          LOG_STATES.map(async (st) => {
            const n = await sapGet<number | string>(sap, `Drafts/$count?$filter=${logsFilter({ status: st })}`).catch(() => null);
            return [st, n == null ? null : Number(n)] as const;
          })
        );
        return NextResponse.json({ summary: Object.fromEntries(counts) }, { headers: { 'Cache-Control': 'no-store' } });
      }
      const status = sp.get('status') as LogStatusFilter;
      const f: LogFilters = {
        q: (sp.get('q') ?? '').slice(0, 60),
        from: sp.get('from') ?? undefined,
        to: sp.get('to') ?? undefined,
        status: STATUSES.includes(status) ? status : 'abiertas',
        page: Number(sp.get('page') ?? 0) || 0,
      };
      const fields = pickExisting(LOG_ROW_FIELDS, await existingSendFields(sap, 'ODRF'));
      const d = await sapGet<{ value?: Record<string, unknown>[] }>(sap, logsPath(f, fields), { Prefer: `odata.maxpagesize=${LOGS_PAGE}` });
      const rows = (d.value ?? []).map(toLogRow);
      return NextResponse.json({ rows, hasMore: rows.length >= LOGS_PAGE }, { headers: { 'Cache-Control': 'no-store' } });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) return NextResponse.json({ error: error.friendly }, { status: error.status });
    console.error('Error reading the sales offers log:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
