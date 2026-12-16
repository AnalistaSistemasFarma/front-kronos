import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { companySap } from '../../../../lib/purchases/authorization';
import { todayBogota } from '../../../../lib/purchases/drafts';
import { customerOrders } from '../../../../lib/sales/customerOrders';
import { PRICE_HISTORY_MONTHS, priceHistoryByItem } from '../../../../lib/sales/priceHistory';
import { canReadLinkedSale, saleLinkOfRequest } from '../../../../lib/sales/requestAccess';
import { sapGet, sapLogout, SapError } from '../../../../lib/sap/serviceLayer';
import { NO_SALE_ACCESS_MESSAGE } from '../../../../lib/sales/directOrder';

/**
 * Customer price history of each item of the offer linked to a request (invoices and orders of the last 12
 * months), for the price authorization. GET ?requestId -> { cardCode, months, items: { [ItemCode]: ItemPriceHistory } }.
 * Same access as the offer detail (requester, authorizers, sales readers). READ ONLY.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const requestId = Number(new URL(request.url).searchParams.get('requestId'));
    if (!requestId) return NextResponse.json({ error: 'Falta requestId' }, { status: 400 });
    const link = await saleLinkOfRequest(requestId);
    if (!link) return NextResponse.json({ error: 'La solicitud no es una oferta de venta' }, { status: 404 });
    if (!(await canReadLinkedSale(email, requestId, link.idCompany))) return NextResponse.json({ error: NO_SALE_ACCESS_MESSAGE }, { status: 403 });

    const sap = await companySap(link.idCompany);
    try {
      const draft = await sapGet<{ CardCode?: string; DocumentLines?: { ItemCode?: string }[] }>(sap, `Drafts(${link.docEntry})?$select=CardCode,DocumentLines`);
      const cardCode = String(draft.CardCode ?? '');
      const codes = (draft.DocumentLines ?? []).map((l) => String(l.ItemCode ?? '')).filter(Boolean);
      if (!cardCode || !codes.length) return NextResponse.json({ cardCode, months: PRICE_HISTORY_MONTHS, items: {} });
      const lines = await customerOrders(sap, cardCode, todayBogota(), { months: PRICE_HISTORY_MONTHS, docs: ['Invoices', 'Orders'] });
      const items = priceHistoryByItem(lines, codes, { exclude: link.orderDocEntry ? [{ type: 'Orders', docEntry: link.orderDocEntry }] : [] });
      return NextResponse.json({ cardCode, months: PRICE_HISTORY_MONTHS, items }, { headers: { 'Cache-Control': 'no-store' } });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) return NextResponse.json({ error: error.friendly }, { status: error.status });
    console.error('Error reading the customer price history:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
