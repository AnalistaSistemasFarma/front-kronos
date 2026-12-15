import { prisma } from '../../../../lib/prisma';
import { parsePositiveId } from '../../../../lib/virtual-warehouse/rules';
import { getWarehouseDetail } from '../../../../lib/virtual-warehouse/service';
import { companyFromUrl, errorResponse, getWarehouseContext, jsonNoStore, requireCompany } from '../_lib/context';

export const dynamic = 'force-dynamic';

/** GET /api/virtual-warehouses/:id?company=N -> zones, racks, routes and plans of one warehouse of company N. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getWarehouseContext();
    if (ctx instanceof Response) return ctx;
    const idCompany = companyFromUrl(request.url);
    const denied = requireCompany(ctx, idCompany);
    if (denied) return denied;
    const id = parsePositiveId((await params).id);
    if (id === null) return jsonNoStore({ error: 'Bodega no válida' }, 400);
    const warehouse = await getWarehouseDetail(prisma, idCompany as number, id);
    if (!warehouse) return jsonNoStore({ error: 'Bodega no encontrada' }, 404);
    return jsonNoStore({ warehouse });
  } catch (error) {
    return errorResponse(error, 'detail');
  }
}
