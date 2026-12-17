import { NextResponse } from 'next/server';
import { prisma } from '../../../../../../../lib/prisma';
import { buildAuditReviewReport } from '../../../../../../../lib/sgc/db/companyAudit';
import { htmlToPdf } from '../../../../../../../lib/sgc/pdf/render';
import { NO_STORE, errorResponse, getSgcRequestContext, jsonNoStore, parseCompanyParam, parseId } from '../../../../_lib/context';
import { AUDIT_TRAIL_FORBIDDEN, canSeeCompanyAudit } from '../../../access';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

/**
 * GET /api/sgc/audit-trail/reviews/<id>/report?company=<id>
 * PDF report (acta) of one signed periodic review of the company audit trail,
 * with the company logo, integrity verified at emission time and the emission
 * stamp. Same permission as the audit trail screen; the download is audited.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getSgcRequestContext(request);
    if (ctx instanceof Response) return ctx;
    const idCompany = parseCompanyParam(request.url);
    if (!idCompany) return jsonNoStore({ error: 'Falta la empresa' }, 400);
    const idReview = parseId((await params).id);
    if (!idReview) return jsonNoStore({ error: 'Revisión inválida' }, 400);
    if (!(await canSeeCompanyAudit(ctx, idCompany))) return jsonNoStore({ error: AUDIT_TRAIL_FORBIDDEN }, 403);
    const { bytes, fileName } = await buildAuditReviewReport(prisma, htmlToPdf, idCompany, idReview, ctx.actor);
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: { ...NO_STORE, 'Content-Type': 'application/pdf', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}` },
    });
  } catch (error) {
    return errorResponse(error, 'auditoria-empresa:acta');
  }
}
