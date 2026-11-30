import { prisma } from '../../../../../lib/prisma';
import { moveSparePart, sparePartMovements } from '../../../../../lib/biomedica/spareParts';
import { errorResponse, jsonNoStore, parseId, readJson } from '../../../sgc/_lib/context';
import { biomedContext } from '../../_acceso';

export const dynamic = 'force-dynamic';

/** GET ?company= — movements of the spare part. POST { company, kind, quantity, equipmentId?, reference?, notes? } — movement. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const c = await biomedContext(request, new URL(request.url).searchParams.get('company'));
    if (c instanceof Response) return c;
    const id = parseId((await params).id);
    if (!id) return jsonNoStore({ error: 'Repuesto inválido' }, 400);
    return jsonNoStore(await sparePartMovements(prisma, c.access, id));
  } catch (error) {
    return errorResponse(error, 'biomedica:spare-parts:movements');
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readJson(request);
    if (!body) return jsonNoStore({ error: 'Petición inválida' }, 400);
    const c = await biomedContext(request, body.company);
    if (c instanceof Response) return c;
    const id = parseId((await params).id);
    if (!id) return jsonNoStore({ error: 'Repuesto inválido' }, 400);
    return jsonNoStore(await moveSparePart(prisma, c.access, id, body, c.actor), 201);
  } catch (error) {
    return errorResponse(error, 'biomedica:spare-parts:move');
  }
}
