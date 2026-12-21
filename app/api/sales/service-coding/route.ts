import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { salesEndpointForUser } from '../../../../lib/sales/access';
import { salesCompanyConfig } from '../../../../lib/sales/companyConfig';
import { sapLogin, sapLogout, SapError } from '../../../../lib/sap/serviceLayer';
import { DEFAULT_TYPE_RULE, isRuleValid } from '../../../../lib/sales/serviceCoding';
import { loadDiscountRules, readClientSites } from '../../../../lib/sales/serviceCodingServer';
import { todayBogota } from '../../../../lib/purchases/drafts';

/**
 * Service codes for the offer form (companies with service_coding_enabled).
 * GET ?companyId&cardCode -> { enabled, clientCode, sites, duplicates, invalid, discounts, typeRule }
 * Companies without service codes get { enabled: false } and the form stays as before.
 * Requires «Ventas · Ofertas» (read) in the company.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const sp = new URL(request.url).searchParams;
    const companyId = Number(sp.get('companyId'));
    const cardCode = (sp.get('cardCode') ?? '').trim().slice(0, 50);
    if (!companyId || !cardCode) return NextResponse.json({ error: 'Faltan datos' }, { status: 400 });
    const a = await salesEndpointForUser(session.user.email, companyId);
    if (!a?.endpoint) return NextResponse.json({ error: 'Sin acceso a ventas en esta empresa' }, { status: 403 });
    const conf = await salesCompanyConfig(companyId);
    if (!conf?.serviceCodingEnabled) return NextResponse.json({ enabled: false });
    const sap = await sapLogin(a.endpoint);
    try {
      const cs = await readClientSites(sap, cardCode);
      const today = todayBogota();
      const discounts = cs.clientCode
        ? (await loadDiscountRules(companyId, cs.clientCode)).filter((r) => isRuleValid(r, today))
        : [];
      return NextResponse.json({
        enabled: true,
        typeRule: conf.serviceTypeRule ?? DEFAULT_TYPE_RULE,
        clientCode: cs.clientCode,
        sites: cs.sites,
        duplicates: cs.duplicates,
        invalid: cs.invalid,
        discounts,
        today,
      });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) return NextResponse.json({ error: error.friendly }, { status: error.status });
    console.error('Error reading service codes:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
