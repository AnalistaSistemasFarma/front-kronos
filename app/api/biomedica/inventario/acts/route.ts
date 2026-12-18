import { NextResponse } from 'next/server';
import { prisma } from '../../../../../lib/prisma';
import { createAct } from '../../../../../lib/biomedica/acts';
import { actorDisplayName } from '../../../../../lib/biomedica/lifeRecord';
import { htmlToPdf } from '../../../../../lib/sgc/pdf/render';
import { NO_STORE, errorResponse, jsonNoStore, rateLimitResponse, readJson } from '../../../sgc/_lib/context';
import { biomedInventoryContext } from '../../_acceso';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

/**
 * POST { company, kind, equipmentIds, recipientName, recipientId?, recipientRole?, purpose?, notes?, findings? } — delivery act
 * (FR-001 / FR-002) or technical visit (FR-010) of the selected serials as a PDF; each equipment gets the event (2026-12-15).
 */
export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    if (!body) return jsonNoStore({ error: 'Petición inválida' }, 400);
    const c = await biomedInventoryContext(request, body.company);
    if (c instanceof Response) return c;
    const limited = rateLimitResponse('archivo', c.email);
    if (limited) return limited;
    const act = await createAct(prisma, c.access, body, c.actor, await actorDisplayName(prisma, c.email));
    const pdf = await htmlToPdf(act.html);
    return new NextResponse(Buffer.from(pdf), {
      status: 200,
      headers: { ...NO_STORE, 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${act.number}.pdf"`, 'X-Content-Type-Options': 'nosniff', 'X-Act-Number': act.number },
    });
  } catch (error) {
    return errorResponse(error, 'biomedica:acts');
  }
}
