import { prisma } from '../../../../../lib/prisma';
import { inventoryRegions } from '../../../../../lib/biomedica/inventario';
import { errorResponse, jsonNoStore } from '../../../sgc/_lib/context';
import { biomedInventoryContext } from '../../_acceso';

export const dynamic = 'force-dynamic';

/** REGIONS MAP (2026-12-15). GET ?company= — equipment by department, commercial zone and status. */
export async function GET(request: Request) {
  try {
    const c = await biomedInventoryContext(request, new URL(request.url).searchParams.get('company'));
    if (c instanceof Response) return c;
    return jsonNoStore(await inventoryRegions(prisma, c.access));
  } catch (error) {
    return errorResponse(error, 'biomedica:inventario:regions');
  }
}
