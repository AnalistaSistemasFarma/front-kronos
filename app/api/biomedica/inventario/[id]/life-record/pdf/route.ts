import { NextResponse } from 'next/server';
import { prisma } from '../../../../../../../lib/prisma';
import { findLifeRecordForm, getLifeRecord, lifeRecordHtml } from '../../../../../../../lib/biomedica/lifeRecord';
import { htmlToPdf } from '../../../../../../../lib/sgc/pdf/render';
import { NO_STORE, errorResponse, jsonNoStore, parseId, rateLimitResponse } from '../../../../../sgc/_lib/context';
import { biomedInventoryContext } from '../../../../_acceso';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET ?company= — «Generar reporte»: the life record as a PDF with all the traceability (phase 3, 2026-11-23). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const c = await biomedInventoryContext(request, new URL(request.url).searchParams.get('company'));
    if (c instanceof Response) return c;
    const limited = rateLimitResponse('archivo', c.email);
    if (limited) return limited;
    const id = parseId((await params).id);
    if (!id) return jsonNoStore({ error: 'Equipo inválido' }, 400);
    const [record, form] = await Promise.all([getLifeRecord(prisma, c.access, id), findLifeRecordForm(prisma, c.access.idCompany)]);
    const pdf = await htmlToPdf(lifeRecordHtml(record, form, { companyName: c.access.companyName, generatedBy: c.email, generatedAt: new Date() }));
    const fileName = `hoja-de-vida-${record.equipment.serie.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60)}.pdf`;
    return new NextResponse(Buffer.from(pdf), {
      status: 200,
      headers: { ...NO_STORE, 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${fileName}"`, 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN' },
    });
  } catch (error) {
    return errorResponse(error, 'biomedica:life-record:pdf');
  }
}
