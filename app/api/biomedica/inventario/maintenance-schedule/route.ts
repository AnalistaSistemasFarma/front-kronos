import { prisma } from '../../../../../lib/prisma';
import { maintenanceSchedule } from '../../../../../lib/biomedica/lifeRecord';
import { scheduleMaintenance } from '../../../../../lib/biomedica/bulkOperations';
import { createSgcMailer } from '../../../../../lib/sgc/email';
import { errorResponse, jsonNoStore, readJson } from '../../../sgc/_lib/context';
import { biomedInventoryContext } from '../../_acceso';

export const dynamic = 'force-dynamic';

/** GET ?company=&year= — preventive maintenance schedule (next due per equipment, overdue first). 2026-11-26. */
export async function GET(request: Request) {
  try {
    const p = new URL(request.url).searchParams;
    const c = await biomedInventoryContext(request, p.get('company'));
    if (c instanceof Response) return c;
    const year = Number(p.get('year')) || null;
    return jsonNoStore({ items: await maintenanceSchedule(prisma, c.access, year) });
  } catch (error) {
    return errorResponse(error, 'biomedica:maintenance-schedule');
  }
}

/**
 * POST { company, equipmentIds, scheduledOn, intervalMonths?, engineerEmail?, reason? } — «Programar mantenimiento» for the
 * selected equipment (2026-11-30). 2026-12-15: administrators only; the responsible engineer gets an email.
 */
export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    if (!body) return jsonNoStore({ error: 'Petición inválida' }, 400);
    const c = await biomedInventoryContext(request, body.company);
    if (c instanceof Response) return c;
    return jsonNoStore(await scheduleMaintenance(prisma, c.access, body, c.actor, createSgcMailer()));
  } catch (error) {
    return errorResponse(error, 'biomedica:maintenance-schedule:save');
  }
}
