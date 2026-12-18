import { NextResponse } from 'next/server';
import { prisma } from '../../../../../lib/prisma';
import { qrLabelsHtml } from '../../../../../lib/biomedica/qrLabels';
import { htmlToPdf } from '../../../../../lib/sgc/pdf/render';
import { NO_STORE, errorResponse, jsonNoStore, rateLimitResponse, readJson } from '../../../sgc/_lib/context';
import { biomedInventoryContext } from '../../_acceso';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

/** POST { company, equipmentIds } — QR labels (PDF) of the selected equipment; each QR opens the equipment page (2026-12-15). */
export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    if (!body) return jsonNoStore({ error: 'Petición inválida' }, 400);
    const c = await biomedInventoryContext(request, body.company);
    if (c instanceof Response) return c;
    const limited = rateLimitResponse('archivo', c.email);
    if (limited) return limited;
    const appUrl = process.env.NEXTAUTH_URL || new URL(request.url).origin;
    const pdf = await htmlToPdf(await qrLabelsHtml(prisma, c.access, body.equipmentIds, appUrl));
    return new NextResponse(Buffer.from(pdf), { status: 200, headers: { ...NO_STORE, 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="etiquetas-qr.pdf"', 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) {
    return errorResponse(error, 'biomedica:qr-labels');
  }
}
