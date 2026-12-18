import { prisma } from '../../../../../../../lib/prisma';
import { voidMaintenance } from '../../../../../../../lib/biomedica/lifeRecord';
import { errorResponse, jsonNoStore, parseId, readJson } from '../../../../../sgc/_lib/context';
import { biomedInventoryContext } from '../../../../_acceso';

export const dynamic = 'force-dynamic';

/** POST { company, reason } — voids a maintenance (it is never deleted or changed; phase 3). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string; maintenanceId: string }> }) {
  try {
    const body = await readJson(request);
    if (!body) return jsonNoStore({ error: 'Petición inválida' }, 400);
    const c = await biomedInventoryContext(request, body.company);
    if (c instanceof Response) return c;
    const p = await params;
    const id = parseId(p.id);
    const maintenanceId = parseId(p.maintenanceId);
    if (!id || !maintenanceId) return jsonNoStore({ error: 'Mantenimiento inválido' }, 400);
    return jsonNoStore(await voidMaintenance(prisma, c.access, id, maintenanceId, body, c.actor));
  } catch (error) {
    return errorResponse(error, 'biomedica:maintenance:void');
  }
}
