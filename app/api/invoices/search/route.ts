import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { getInvoicesCompany, loginCompany } from '../../../../lib/invoices/access';
import type { LookupKind } from '../../../../lib/purchases/lookups';
import { PAGE_SIZE, searchPath, searchRows } from '../../../../lib/purchases/search';
import { sapGet, sapLogout, SapError } from '../../../../lib/sap/serviceLayer';

const KINDS: LookupKind[] = ['vendor', 'item', 'account', 'tax', 'costing'];

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const sp = new URL(request.url).searchParams;
    const companyId = Number(sp.get('companyId'));
    const kind = sp.get('kind') as LookupKind;
    if (!companyId || !KINDS.includes(kind)) return NextResponse.json({ error: 'Falta companyId o kind válido' }, { status: 400 });
    const page = Math.min(200, Math.max(0, Number(sp.get('page') ?? 0) || 0));
    const q = (sp.get('q') ?? '').slice(0, 60);

    const company = await getInvoicesCompany(session.user.email, companyId);
    if (!company) return NextResponse.json({ error: 'Sin acceso a esta empresa' }, { status: 403 });
    const sap = await loginCompany(company);
    try {
      const data = await sapGet<{ value?: Record<string, unknown>[] }>(sap, searchPath(kind, q, page), {
        Prefer: `odata.maxpagesize=${kind === 'costing' ? 5000 : PAGE_SIZE}`,
      });
      const result = searchRows(kind, data.value ?? [], q, page);
      const rows =
        kind === 'tax'
          ? result.rows.map((r) => ({ ...r, option: { ...r.option, fill: { ...r.option.fill, Rate: String(Number(r.Rate) || 0) } } }))
          : result.rows;
      return NextResponse.json({ rows, page, hasMore: result.hasMore }, { headers: { 'Cache-Control': 'no-store' } });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) return NextResponse.json({ error: error.friendly }, { status: error.status });
    console.error('Expanded SAP search error for supplier invoices:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
