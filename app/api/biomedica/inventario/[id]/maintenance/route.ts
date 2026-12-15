import { prisma } from '../../../../../../lib/prisma';
import { createMaintenance } from '../../../../../../lib/biomedica/lifeRecord';
import { errorResponse, jsonNoStore, parseId, readJson } from '../../../../sgc/_lib/context';
import { biomedInventoryContext } from '../../../_acceso';

export const dynamic = 'force-dynamic';

/** POST { company, performedOn, kind, reportNumber?, checklist?, notes?, responsible, formRecordId? } — new maintenance (phase 3). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson(request);
    if (!body) return jsonNoStore({ error: 'Petición inválida' }, 400);
    const c = await biomedInventoryContext(request, body.company);
    if (c instanceof Response) return c;
    const id = parseId((await params).id);
    if (!id) return jsonNoStore({ error: 'Equipo inválido' }, 400);
    return jsonNoStore(await createMaintenance(prisma, c.access, id, body, c.actor), 201);
  } catch (error) {
    return errorResponse(error, 'biomedica:maintenance:create');
  }
}
