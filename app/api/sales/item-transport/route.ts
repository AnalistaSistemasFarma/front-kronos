import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { salesEndpointForUser } from '../../../../lib/sales/access';
import { sapGet, sapLogin, sapLogout, SapError } from '../../../../lib/sap/serviceLayer';
import {
  toItemTransport,
  transportFieldPath,
  transportItemPaths,
  uniqueCodes,
  type ItemTransport,
} from '../../../../lib/sales/transport';

/**
 * Transport type (cold / dry) of the items of a sales offer.
 * POST { companyId, codes: string[] } -> { enabled, items: { [ItemCode]: { transport, temperature } } }.
 * enabled is false when the company's SAP has no OITM.U_IT_TipoTransporte field (only OLP has it today).
 */

/** Whether each SAP database has the field, cached for one hour. */
const fieldCache = new Map<string, { enabled: boolean; at: number }>();
const FIELD_TTL_MS = 60 * 60 * 1000;

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const body = await request.json().catch(() => ({}));
    const companyId = Number(body?.companyId);
    const codes = uniqueCodes(Array.isArray(body?.codes) ? body.codes : []);
    if (!companyId) return NextResponse.json({ error: 'Falta companyId' }, { status: 400 });
    const access = await salesEndpointForUser(session.user.email, companyId);
    if (!access?.endpoint) return NextResponse.json({ error: 'Sin acceso a ventas en esta empresa' }, { status: 403 });

    const key = `${access.endpoint.baseUrl}|${access.endpoint.companyDB}`;
    const cached = fieldCache.get(key);
    if (cached && !cached.enabled && Date.now() - cached.at < FIELD_TTL_MS) {
      return NextResponse.json({ enabled: false, items: {} });
    }

    const sap = await sapLogin(access.endpoint);
    try {
      let enabled = cached && Date.now() - cached.at < FIELD_TTL_MS ? cached.enabled : null;
      if (enabled == null) {
        const md = await sapGet<{ value?: unknown[] }>(sap, transportFieldPath());
        enabled = (md.value ?? []).length > 0;
        fieldCache.set(key, { enabled, at: Date.now() });
      }
      if (!enabled) return NextResponse.json({ enabled: false, items: {} });

      const items: Record<string, ItemTransport> = {};
      for (const path of transportItemPaths(codes)) {
        const data = await sapGet<{ value?: Record<string, unknown>[] }>(sap, path);
        for (const row of data.value ?? []) items[String(row.ItemCode)] = toItemTransport(row);
      }
      return NextResponse.json({ enabled: true, items }, { headers: { 'Cache-Control': 'no-store' } });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) return NextResponse.json({ error: error.friendly }, { status: error.status });
    console.error('Error reading item transport type:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
