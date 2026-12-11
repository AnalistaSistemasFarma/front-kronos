import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { getSalesLogsAccess, isReady } from '../../../../lib/sales/access';
import { LOG_ROW_FIELDS, LOG_STATES, LOGS_PAGE, logsFilter, logsPath, toLogRow, type LogFilters, type LogStatusFilter } from '../../../../lib/sales/offerLogs';
import { offerView } from '../../../../lib/sales/offerView';
import { existingSendFields, pickExisting } from '../../../../lib/sales/sendFields';
import { sapGet, sapLogin, sapLogout, SapError } from '../../../../lib/sap/serviceLayer';

/**
 * «Logs Proceso Ventas» board (SAPSEND /process/sells/logsells): sales offers with the trace of each stage.
 *  GET ?companies=1                                   -> { companies } (without credentials)
 *  GET ?companyId&q&from&to&status&page               -> { rows, hasMore }
 *  GET ?companyId&summary=1                           -> { summary: { [state]: count } } (open offers per state)
 *  GET ?companyId&docEntry=N                          -> { offer, lines, trace, credit, quotationNum, requestId }
 * Access: «Logs Proceso Ventas» or any sales offers permission in the company. Read only.
 */
const STATUSES: LogStatusFilter[] = ['abiertas', 'todas', 'cerradas', ...LOG_STATES];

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
        const out = await offerView(sap, companyId, 'Drafts', docEntry);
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
