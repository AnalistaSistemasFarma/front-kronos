import { NextResponse } from 'next/server';
import { prisma } from '../../../../../lib/prisma';
import { damageReport, damageReportXlsx, parseYear } from '../../../../../lib/biomedica/reports';
import { NO_STORE, errorResponse, jsonNoStore } from '../../../sgc/_lib/context';
import { biomedInventoryContext } from '../../_acceso';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET ?company=&year=[&format=xlsx] — damaged and missing pumps per customer in the year, with their value (2026-12-15). */
export async function GET(request: Request) {
  try {
    const p = new URL(request.url).searchParams;
    const c = await biomedInventoryContext(request, p.get('company'));
    if (c instanceof Response) return c;
    const report = await damageReport(prisma, c.access, parseYear(p.get('year')));
    if (p.get('format') !== 'xlsx') return jsonNoStore(report);
    const bytes = await damageReportXlsx(report, c.access.companyName);
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: { ...NO_STORE, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="danos-equipos-biomedicos-${report.year}.xlsx"` },
    });
  } catch (error) {
    return errorResponse(error, 'biomedica:damage-report');
  }
}
