import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../../../auth/[...nextauth]/route';
import { companySap } from '../../../../../../lib/purchases/authorization';
import { canReadLinkedSale, saleLinkOfRequest } from '../../../../../../lib/sales/requestAccess';
import { orderLookupFilter } from '../../../../../../lib/sales/publish';
import { emptyChain, readDocumentChain, type DocumentChain } from '../../../../../../lib/sales/documentChain';
import { sapGet, sapGetAll, sapLogout } from '../../../../../../lib/sap/serviceLayer';
import { NO_SALE_ACCESS_MESSAGE } from '../../../../../../lib/sales/directOrder';

/**
 * SAP document chain of the sales offer linked to a request: order -> deliveries ->
 * invoices -> credit notes, read live from the company Service Layer (read only).
 * GET -> { chain, readAt } | { chain: null } when the request has no sales order yet.
 * Same access rule as /api/sales/by-request (requester, approvers, authorization pool
 * or sales readers of the company). Short in-memory cache so SAP is not hit on every view.
 */

const CACHE_MS = 60_000;
const cache = new Map<number, { at: number; body: { chain: DocumentChain | null; readAt: string } }>();

export async function GET(_req: Request, { params }: { params: Promise<{ requestId: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const requestId = Number((await params).requestId);
  if (!Number.isInteger(requestId) || requestId <= 0) return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 });

  try {
    const link = await saleLinkOfRequest(requestId);
    if (!link) return NextResponse.json({ chain: null }, { status: 404 });
    if (!(await canReadLinkedSale(session.user.email, requestId, link.idCompany))) {
      return NextResponse.json({ error: NO_SALE_ACCESS_MESSAGE }, { status: 403 });
    }

    const hit = cache.get(requestId);
    if (hit && Date.now() - hit.at < CACHE_MS) {
      return NextResponse.json(hit.body, { headers: { 'Cache-Control': 'private, max-age=60' } });
    }

    const sap = await companySap(link.idCompany);
    let chain: DocumentChain | null = null;
    try {
      let orderEntry = link.orderDocEntry;
      if (!orderEntry) {
        const found = await sapGet<{ value?: { DocEntry: number }[] }>(
          sap,
          `Orders?$select=DocEntry&$filter=${orderLookupFilter(link.docEntry)}&$orderby=DocEntry&$top=1`
        );
        orderEntry = found?.value?.[0]?.DocEntry ?? null;
      }
      chain = orderEntry
        ? await readDocumentChain(
            orderEntry,
            (path) => sapGetAll<Record<string, unknown>>(sap, path, { pageSize: 500, cap: 5000 }),
            (path) => sapGet<Record<string, unknown>>(sap, path)
          )
        : emptyChain();
    } finally {
      await sapLogout(sap);
    }

    const body = { chain, readAt: new Date().toISOString() };
    cache.set(requestId, { at: Date.now(), body });
    if (cache.size > 500) {
      for (const [k, v] of cache) if (Date.now() - v.at >= CACHE_MS) cache.delete(k);
    }
    return NextResponse.json(body, { headers: { 'Cache-Control': 'private, max-age=60' } });
  } catch (error) {
    console.error('Error reading the SAP document chain of the request:', error);
    return NextResponse.json({ error: 'No se pudo consultar SAP' }, { status: 502 });
  }
}
