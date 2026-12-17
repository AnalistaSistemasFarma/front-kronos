import { NextResponse } from 'next/server';
import { prisma } from '../../../../lib/prisma';
import { SGC_AUDIT_TRAIL_HEADERS, SGC_AUDIT_TRAIL_XLSX_WIDTHS, auditTrailRowCells, auditTrailToCsv, parseAuditTrailQuery } from '../../../../lib/sgc/auditTrail';
import { exportCompanyAudit, queryCompanyAudit } from '../../../../lib/sgc/db/companyAudit';
import { formatBogotaDateTime } from '../../../../lib/sgc/watermark';
import { NO_STORE, errorResponse, getSgcRequestContext, jsonNoStore, parseCompanyParam } from '../_lib/context';
import { AUDIT_TRAIL_FORBIDDEN, canSeeCompanyAudit } from './access';

export const dynamic = 'force-dynamic';

/**
 * GET /api/sgc/audit-trail?company=<id>[&from=&to=&user=&document=&action=&page=&pageSize=][&format=csv|xlsx]
 * COMPANY AUDIT TRAIL (COD-11): the whole company's sgc.audit_log, filtered and
 * paginated (JSON) or exported (CSV / Excel). Every query and export is audited.
 */
export async function GET(request: Request) {
  try {
    const ctx = await getSgcRequestContext(request);
    if (ctx instanceof Response) return ctx;
    const idCompany = parseCompanyParam(request.url);
    if (!idCompany) return jsonNoStore({ error: 'Falta la empresa' }, 400);
    if (!(await canSeeCompanyAudit(ctx, idCompany))) return jsonNoStore({ error: AUDIT_TRAIL_FORBIDDEN }, 403);
    const params = new URL(request.url).searchParams;
    const query = parseAuditTrailQuery(params);
    const format = params.get('format');
    if (format !== 'csv' && format !== 'xlsx') {
      return jsonNoStore(await queryCompanyAudit(prisma, idCompany, query.filters, query.page, query.pageSize, ctx.actor));
    }

    const { rows, truncated } = await exportCompanyAudit(prisma, idCompany, query.filters, format, ctx.actor);
    const stamp = formatBogotaDateTime(new Date()).replace(' ', '-').replace(':', '');
    const fileName = `auditoria-sgc-${idCompany}-${stamp}.${format}`;
    const disposition = { 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`, 'X-Sgc-Truncated': truncated ? '1' : '0' };
    if (format === 'csv') {
      return new NextResponse(auditTrailToCsv(rows), { status: 200, headers: { ...NO_STORE, ...disposition, 'Content-Type': 'text/csv; charset=utf-8' } });
    }
    const { default: ExcelJS } = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    wb.creator = ctx.email;
    const ws = wb.addWorksheet('Auditoría');
    ws.addRow([...SGC_AUDIT_TRAIL_HEADERS]).font = { bold: true };
    for (const r of rows) ws.addRow(auditTrailRowCells(r));
    ws.columns.forEach((col, i) => {
      col.width = SGC_AUDIT_TRAIL_XLSX_WIDTHS[i] ?? 18;
    });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    const bytes = new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    return new NextResponse(Buffer.from(bytes), { status: 200, headers: { ...NO_STORE, ...disposition, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
  } catch (error) {
    return errorResponse(error, 'auditoria-empresa');
  }
}
