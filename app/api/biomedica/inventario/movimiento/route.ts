import { prisma } from '../../../../../lib/prisma';
import { moverEquipos } from '../../../../../lib/biomedica/inventario';
import { notifyReturn, resolveReturnReason } from '../../../../../lib/biomedica/returns';
import { createSgcMailer } from '../../../../../lib/sgc/email';
import { resolveDeliveryPoint, withCompanySap } from '../../../../../lib/biomedica/sapCustomers';
import { SapError } from '../../../../../lib/sap/serviceLayer';
import { errorResponse, jsonNoStore, readJson } from '../../../sgc/_lib/context';
import { biomedInventoryContext } from '../../_acceso';

export const dynamic = 'force-dynamic';

/**
 * POST { company, accion, ids, cliente?, sede?, zona?, ciudad?, observacion? } — moves the selected equipment (legacy API fields).
 * 2026-11-30: «distribuir» takes { customerCode, shipToCode } instead of free text: the location is one of the
 * customer's delivery points in SAP (checked here, read only).
 * 2026-12-14: «devolver» takes { returnReasonId } (an active reason of the company) and emails the biomedical engineers.
 */
export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    if (!body) return jsonNoStore({ error: 'Petición inválida' }, 400);
    const c = await biomedInventoryContext(request, body.company);
    if (c instanceof Response) return c;
    if (body.accion === 'distribuir') {
      const point = await withCompanySap(prisma, c.access.idCompany, (get) => resolveDeliveryPoint(get, body.customerCode, body.shipToCode));
      return jsonNoStore(await moverEquipos(prisma, c.access, { ...body, ...point }, c.actor));
    }
    if (body.accion === 'devolver') {
      const returnReason = await resolveReturnReason(prisma, c.access.idCompany, body.returnReasonId);
      const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0) : [];
      const before = ids.length
        ? await prisma.biomedEquipo.findMany({ where: { id_company: c.access.idCompany, id_biomed_equipo: { in: ids.slice(0, 6000) } }, select: { serie: true, equipo: true, modelo: true, cliente: true } })
        : [];
      const moved = await moverEquipos(prisma, c.access, { ...body, customerCode: null, shipToCode: null, returnReason }, c.actor);
      const notes = typeof body.observacion === 'string' ? body.observacion.trim().slice(0, 1000) || null : null;
      // The notice never undoes the return: a mail failure is only reported back.
      const sent = await notifyReturn(prisma, createSgcMailer(), c.access, { equipment: before, reason: returnReason, notes, actorEmail: c.email }).catch(() => []);
      return jsonNoStore({ ...moved, notified: sent.filter((x) => x.ok).length });
    }
    return jsonNoStore(await moverEquipos(prisma, c.access, { ...body, customerCode: null, shipToCode: null }, c.actor));
  } catch (error) {
    if (error instanceof SapError) return jsonNoStore({ error: error.friendly }, error.status);
    return errorResponse(error, 'biomedica:inventario:movimiento');
  }
}
