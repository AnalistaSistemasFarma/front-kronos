import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { getSalesOffersBoardAccess, isReady } from '../../../../lib/sales/access';
import {
  OFFER_SEND_FIELDS, OFFER_STATES, OFFERS_PAGE, OFFERS_VIEWS, offersEntity, offersFilter, offersPath, toOfferRow, type OffersFilters, type OffersView,
} from '../../../../lib/sales/offersBoard';
import { offerView } from '../../../../lib/sales/offerView';
import { existingSendFields, pickExisting } from '../../../../lib/sales/sendFields';
import { sapGet, sapLogin, sapLogout, SapError } from '../../../../lib/sap/serviceLayer';

/**
 * «Ofertas de Ventas» board (SAPSEND /process/sells/salesoffers). Consultation only.
 *  GET ?companies=1                                   -> { companies } (without credentials)
 *  GET ?companyId&q&from&to&view&page                 -> { rows, hasMore }
 *  GET ?companyId&summary=1                           -> { summary: { [state]: count } } (offers in process per state)
 *  GET ?companyId&entity=Drafts|Quotations&docEntry=N -> offer view (same as the offers log board)
 * Access: «Ofertas de Ventas» or any sales offers permission in the company. Read only.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const sp = new URL(request.url).searchParams;
    const access = await getSalesOffersBoardAccess(session.user.email);
    if (sp.get('companies') === '1') {
      return NextResponse.json({ companies: access.map((x) => ({ idCompany: x.idCompany, companyName: x.companyName, ready: isReady(x) })) });
    }
    const companyId = Number(sp.get('companyId'));
    if (!companyId) return NextResponse.json({ error: 'Falta companyId' }, { status: 400 });
    const a = access.find((x) => x.idCompany === companyId && isReady(x));
    if (!a?.endpoint) return NextResponse.json({ error: 'Sin acceso a las ofertas de venta de esta empresa.' }, { status: 403 });
    const sap = await sapLogin(a.endpoint);
    try {
      const docEntry = Number(sp.get('docEntry'));
      if (docEntry) {
        const entity = sp.get('entity') === 'Quotations' ? 'Quotations' : 'Drafts';
        const out = await offerView(sap, companyId, entity, docEntry);
        if (!out) return NextResponse.json({ error: 'El documento no es una oferta de venta.' }, { status: 404 });
        return NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } });
      }
      if (sp.get('summary') === '1') {
        const counts = await Promise.all(
          OFFER_STATES.map(async (st) => {
            const n = await sapGet<number | string>(sap, `Drafts/$count?$filter=${offersFilter({ view: st })}`).catch(() => null);
            return [st, n == null ? null : Number(n)] as const;
          })
        );
        return NextResponse.json({ summary: Object.fromEntries(counts) }, { headers: { 'Cache-Control': 'no-store' } });
      }
      const view = sp.get('view') as OffersView;
      const f: OffersFilters = {
        q: (sp.get('q') ?? '').slice(0, 60),
        from: sp.get('from') ?? undefined,
        to: sp.get('to') ?? undefined,
        view: OFFERS_VIEWS.includes(view) ? view : 'por_tramitar',
        page: Number(sp.get('page') ?? 0) || 0,
      };
      const entity = offersEntity(f.view);
      const fields = pickExisting(OFFER_SEND_FIELDS, await existingSendFields(sap, entity === 'Drafts' ? 'ODRF' : 'OQUT'));
      const d = await sapGet<{ value?: Record<string, unknown>[] }>(sap, offersPath(f, fields), { Prefer: `odata.maxpagesize=${OFFERS_PAGE}` });
      const raw = d.value ?? [];
      let rows = raw.map((r) => toOfferRow(r, entity));
      if (f.view === 'backorder') rows = rows.filter((r) => r.backorderLines > 0);
      return NextResponse.json({ rows, hasMore: raw.length >= OFFERS_PAGE }, { headers: { 'Cache-Control': 'no-store' } });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) return NextResponse.json({ error: error.friendly }, { status: error.status });
    console.error('Error reading the sales offers board:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
