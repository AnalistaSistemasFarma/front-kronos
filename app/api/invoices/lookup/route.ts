import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { getInvoicesCompany, loginCompany } from '../../../../lib/invoices/access';
import { lookupPath, toOptions, type LookupKind, type LookupOption } from '../../../../lib/purchases/lookups';
import { odataString } from '../../../../lib/purchases/drafts';
import { sapGet, sapLogout, SapError } from '../../../../lib/sap/serviceLayer';

const KINDS: LookupKind[] = ['vendor', 'item', 'account', 'tax', 'costing'];

function taxPath(q: string): string {
  const t = odataString(q.trim());
  return `SalesTaxCodes?$top=10&$select=Code,Name,Rate&$filter=contains(Code,${t}) and Inactive eq 'tNO' and ValidForAP eq 'tYES'`;
}

function taxOptions(rows: Record<string, unknown>[]): LookupOption[] {
  return rows.map((r) => ({
    value: String(r.Code ?? ''),
    label: `${String(r.Code ?? '')} · ${String(r.Name ?? '')}`,
    fill: { Rate: String(Number(r.Rate) || 0) },
  }));
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const sp = new URL(request.url).searchParams;
    const companyId = Number(sp.get('companyId'));
    const kind = sp.get('kind') as LookupKind;
    const q = (sp.get('q') ?? '').slice(0, 60);
    if (!companyId || !KINDS.includes(kind)) {
      return NextResponse.json({ error: 'Falta companyId o kind válido' }, { status: 400 });
    }
    if (q.trim().length < 2) return NextResponse.json({ options: [] });

    const company = await getInvoicesCompany(session.user.email, companyId);
    if (!company) return NextResponse.json({ error: 'Sin acceso a esta empresa' }, { status: 403 });

    const sap = await loginCompany(company);
    try {
      const path = kind === 'tax' ? taxPath(q) : lookupPath(kind, q);
      const data = await sapGet<{ value?: Record<string, unknown>[] }>(sap, path);
      const rows = data.value ?? [];
      return NextResponse.json(
        { options: kind === 'tax' ? taxOptions(rows) : toOptions(kind, rows, q) },
        { headers: { 'Cache-Control': 'no-store, max-age=0' } }
      );
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) return NextResponse.json({ error: error.friendly }, { status: error.status });
    console.error('SAP lookup error for supplier invoices:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
