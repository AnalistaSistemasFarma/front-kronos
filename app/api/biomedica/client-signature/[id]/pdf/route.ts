import { NextResponse } from 'next/server';
import { prisma } from '../../../../../../lib/prisma';
import { signedReportsHtml } from '../../../../../../lib/biomedica/clientSignature';
import { htmlToPdf } from '../../../../../../lib/sgc/pdf/render';
import { NO_STORE, errorResponse, jsonNoStore, parseId, rateLimitResponse } from '../../../../sgc/_lib/context';
import { biomedInventoryContext } from '../../../_acceso';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

/** GET ?company= — the maintenance reports signed by the customer, as one PDF (2026-12-15). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const c = await biomedInventoryContext(request, new URL(request.url).searchParams.get('company'));
    if (c instanceof Response) return c;
    const limited = rateLimitResponse('archivo', c.email);
    if (limited) return limited;
    const id = parseId((await params).id);
    if (!id) return jsonNoStore({ error: 'Firma inválida' }, 400);
    const report = await signedReportsHtml(prisma, c.access, id);
    const pdf = await htmlToPdf(report.html);
    return new NextResponse(Buffer.from(pdf), { status: 200, headers: { ...NO_STORE, 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="reportes-mantenimiento-${id}.pdf"`, 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) {
    return errorResponse(error, 'biomedica:client-signature:pdf');
  }
}
