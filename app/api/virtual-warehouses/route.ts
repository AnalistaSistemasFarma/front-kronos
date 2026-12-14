import { prisma } from '../../../lib/prisma';
import { listWarehouses } from '../../../lib/virtual-warehouse/service';
import { companyFromUrl, errorResponse, getWarehouseContext, jsonNoStore, requireCompany } from './_lib/context';

export const dynamic = 'force-dynamic';

/**
 * GET /api/virtual-warehouses            -> companies where the person holds «Bodegas virtuales».
 * GET /api/virtual-warehouses?company=N  -> the same plus the warehouses of company N (403 without the grant).
 */
export async function GET(request: Request) {
  try {
    const ctx = await getWarehouseContext();
    if (ctx instanceof Response) return ctx;
    const companies = ctx.access;
    const raw = new URL(request.url).searchParams.get('company');
    if (raw === null) return jsonNoStore({ companies });
    const idCompany = companyFromUrl(request.url);
    const denied = requireCompany(ctx, idCompany);
    if (denied) return denied;
    return jsonNoStore({ companies, warehouses: await listWarehouses(prisma, idCompany as number) });
  } catch (error) {
    return errorResponse(error, 'list');
  }
}
