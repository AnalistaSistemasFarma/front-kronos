import { prisma } from '../../../../../lib/prisma';
import { moverEquipos } from '../../../../../lib/biomedica/inventario';
import { resolveDeliveryPoint, withCompanySap } from '../../../../../lib/biomedica/sapCustomers';
import { SapError } from '../../../../../lib/sap/serviceLayer';
import { errorResponse, jsonNoStore, readJson } from '../../../sgc/_lib/context';
import { biomedContext } from '../../_acceso';

export const dynamic = 'force-dynamic';

/**
 * POST { company, accion, ids, cliente?, sede?, zona?, ciudad?, observacion? } — moves the selected equipment (legacy API fields).
 * 2026-11-30: «distribuir» takes { customerCode, shipToCode } instead of free text: the location is one of the
 * customer's delivery points in SAP (checked here, read only).
 */
export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    if (!body) return jsonNoStore({ error: 'Petición inválida' }, 400);
    const c = await biomedContext(request, body.company);
    if (c instanceof Response) return c;
    if (body.accion === 'distribuir') {
      const point = await withCompanySap(prisma, c.access.idCompany, (get) => resolveDeliveryPoint(get, body.customerCode, body.shipToCode));
      return jsonNoStore(await moverEquipos(prisma, c.access, { ...body, ...point }, c.actor));
    }
    return jsonNoStore(await moverEquipos(prisma, c.access, { ...body, customerCode: null, shipToCode: null }, c.actor));
  } catch (error) {
    if (error instanceof SapError) return jsonNoStore({ error: error.friendly }, error.status);
    return errorResponse(error, 'biomedica:inventario:movimiento');
  }
}
