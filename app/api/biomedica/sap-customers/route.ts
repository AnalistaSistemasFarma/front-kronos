import { prisma } from '../../../../lib/prisma';
import { customerDeliveryPoints, searchCustomers, withCompanySap } from '../../../../lib/biomedica/sapCustomers';
import { SapError } from '../../../../lib/sap/serviceLayer';
import { errorResponse, jsonNoStore } from '../../sgc/_lib/context';
import { biomedContext } from '../_acceso';

export const dynamic = 'force-dynamic';

/**
 * SAP customers for the equipment distribution (2026-11-30, read only).
 * GET ?company=&q=        → { customers: [{ cardCode, cardName, city }] }
 * GET ?company=&cardCode= → { cardCode, cardName, points: [{ code, street, city, county, isDefault }] }
 */
export async function GET(request: Request) {
  try {
    const p = new URL(request.url).searchParams;
    const c = await biomedContext(request, p.get('company'));
    if (c instanceof Response) return c;
    const cardCode = (p.get('cardCode') ?? '').trim();
    if (cardCode) return jsonNoStore(await withCompanySap(prisma, c.access.idCompany, (get) => customerDeliveryPoints(get, cardCode)));
    const q = (p.get('q') ?? '').trim();
    if (q.length < 2) return jsonNoStore({ customers: [] });
    return jsonNoStore({ customers: await withCompanySap(prisma, c.access.idCompany, (get) => searchCustomers(get, q)) });
  } catch (error) {
    if (error instanceof SapError) return jsonNoStore({ error: error.friendly }, error.status);
    return errorResponse(error, 'biomedica:sap-customers');
  }
}
