import { prisma } from '../../../../lib/prisma';
import { listReturnReasons, saveReturnReason } from '../../../../lib/biomedica/returns';
import { errorResponse, jsonNoStore, readJson } from '../../sgc/_lib/context';
import { biomedContext } from '../_acceso';

export const dynamic = 'force-dynamic';

/** RETURN REASONS (2026-12-14). GET ?company=&all=1 — list (all = with inactive ones). POST { company, id?, label?, active?, sortOrder? } — create or change. */
export async function GET(request: Request) {
  try {
    const p = new URL(request.url).searchParams;
    const c = await biomedContext(request, p.get('company'));
    if (c instanceof Response) return c;
    return jsonNoStore({ items: await listReturnReasons(prisma, c.access, p.get('all') === '1') });
  } catch (error) {
    return errorResponse(error, 'biomedica:return-reasons');
  }
}

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    if (!body) return jsonNoStore({ error: 'Petición inválida' }, 400);
    const c = await biomedContext(request, body.company);
    if (c instanceof Response) return c;
    return jsonNoStore(await saveReturnReason(prisma, c.access, body, c.email));
  } catch (error) {
    return errorResponse(error, 'biomedica:return-reasons:save');
  }
}
