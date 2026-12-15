import { prisma } from '../../../../../lib/prisma';
import { createBulkMaintenance } from '../../../../../lib/biomedica/bulkOperations';
import { errorResponse, jsonNoStore, readJson } from '../../../sgc/_lib/context';
import { biomedInventoryContext } from '../../_acceso';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** POST { company, equipmentIds, performedOn, kind, reportNumber?, checklist?, notes? } — same maintenance for several equipment (2026-11-30). */
export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    if (!body) return jsonNoStore({ error: 'Petición inválida' }, 400);
    const c = await biomedInventoryContext(request, body.company);
    if (c instanceof Response) return c;
    return jsonNoStore(await createBulkMaintenance(prisma, c.access, body, c.actor), 201);
  } catch (error) {
    return errorResponse(error, 'biomedica:bulk-maintenance');
  }
}
