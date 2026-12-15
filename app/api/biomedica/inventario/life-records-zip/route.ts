import { NextResponse } from 'next/server';
import { prisma } from '../../../../../lib/prisma';
import { lifeRecordsZip } from '../../../../../lib/biomedica/bulkOperations';
import { htmlToPdf } from '../../../../../lib/sgc/pdf/render';
import { NO_STORE, errorResponse, jsonNoStore, rateLimitResponse, readJson } from '../../../sgc/_lib/context';
import { biomedInventoryContext } from '../../_acceso';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/** POST { company, equipmentIds } — life records of the selected equipment in a ZIP by customer / delivery point / serial (2026-11-30). */
export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    if (!body) return jsonNoStore({ error: 'Petición inválida' }, 400);
    const c = await biomedInventoryContext(request, body.company);
    if (c instanceof Response) return c;
    const limited = rateLimitResponse('archivo', c.email);
    if (limited) return limited;
    const { zip, files } = await lifeRecordsZip(prisma, c.access, body.equipmentIds, htmlToPdf, { generatedBy: c.email, generatedAt: new Date() });
    const stamp = new Date().toISOString().slice(0, 10);
    return new NextResponse(Buffer.from(zip), {
      status: 200,
      headers: { ...NO_STORE, 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="hojas-de-vida-${stamp}.zip"`, 'X-Files': String(files) },
    });
  } catch (error) {
    return errorResponse(error, 'biomedica:life-records-zip');
  }
}
