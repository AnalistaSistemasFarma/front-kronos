import { prisma } from '../../../../../../lib/prisma';
import { getLifeRecord, saveLifeRecord } from '../../../../../../lib/biomedica/lifeRecord';
import { errorResponse, jsonNoStore, parseId, readJson } from '../../../../sgc/_lib/context';
import { biomedInventoryContext } from '../../../_acceso';

export const dynamic = 'force-dynamic';

/**
 * Equipment LIFE RECORD (phase 3, 2026-11-23).
 * GET ?company= — data, summary (intake, useful life, interval, next preventive), maintenance, filled forms and history.
 * PATCH { company, intakeDate?, usefulLifeYears?, maintenanceIntervalMonths?, reason? } — life record data.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const c = await biomedInventoryContext(request, new URL(request.url).searchParams.get('company'));
    if (c instanceof Response) return c;
    const id = parseId((await params).id);
    if (!id) return jsonNoStore({ error: 'Equipo inválido' }, 400);
    return jsonNoStore(await getLifeRecord(prisma, c.access, id));
  } catch (error) {
    return errorResponse(error, 'biomedica:life-record');
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson(request);
    if (!body) return jsonNoStore({ error: 'Petición inválida' }, 400);
    const c = await biomedInventoryContext(request, body.company);
    if (c instanceof Response) return c;
    const id = parseId((await params).id);
    if (!id) return jsonNoStore({ error: 'Equipo inválido' }, 400);
    return jsonNoStore(await saveLifeRecord(prisma, c.access, id, body, c.actor));
  } catch (error) {
    return errorResponse(error, 'biomedica:life-record:save');
  }
}
