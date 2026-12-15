import { prisma } from '../../../../../lib/prisma';
import { parseYear, sparePartsByZone } from '../../../../../lib/biomedica/reports';
import { errorResponse, jsonNoStore } from '../../../sgc/_lib/context';
import { biomedContext } from '../../_acceso';

export const dynamic = 'force-dynamic';

/** GET ?company=&year= — spare parts and supplies used per commercial zone in the year (2026-12-15). */
export async function GET(request: Request) {
  try {
    const p = new URL(request.url).searchParams;
    const c = await biomedContext(request, p.get('company'));
    if (c instanceof Response) return c;
    return jsonNoStore(await sparePartsByZone(prisma, c.access, parseYear(p.get('year'))));
  } catch (error) {
    return errorResponse(error, 'biomedica:spare-parts:by-zone');
  }
}
