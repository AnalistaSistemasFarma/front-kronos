import { prisma } from '../../../../../lib/prisma';
import { listAuditReviews, signAuditReview } from '../../../../../lib/sgc/db/companyAudit';
import { synerlinkPasswordVerifier } from '../../../../../lib/sgc/signature/reauth';
import { errorResponse, getSgcRequestContext, jsonNoStore, parseCompanyParam, readJson } from '../../_lib/context';
import { AUDIT_TRAIL_FORBIDDEN, canSeeCompanyAudit } from '../access';

export const dynamic = 'force-dynamic';

/**
 * GET  /api/sgc/audit-trail/reviews?company=<id>  signed reviews of the audit trail (sgc.audit_review)
 * POST { company, periodFrom, periodTo, observations, conclusion, consentAccepted, password }
 *      signs the periodic review with the SGC electronic signature (re-authentication).
 */
export async function GET(request: Request) {
  try {
    const ctx = await getSgcRequestContext(request);
    if (ctx instanceof Response) return ctx;
    const idCompany = parseCompanyParam(request.url);
    if (!idCompany) return jsonNoStore({ error: 'Falta la empresa' }, 400);
    if (!(await canSeeCompanyAudit(ctx, idCompany))) return jsonNoStore({ error: AUDIT_TRAIL_FORBIDDEN }, 403);
    return jsonNoStore({ reviews: await listAuditReviews(prisma, idCompany) });
  } catch (error) {
    return errorResponse(error, 'auditoria-empresa:revisiones');
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await getSgcRequestContext(request);
    if (ctx instanceof Response) return ctx;
    const body = await readJson(request);
    const idCompany = Number(body?.company);
    if (!body || !Number.isInteger(idCompany) || idCompany < 1) return jsonNoStore({ error: 'Falta la empresa' }, 400);
    if (!(await canSeeCompanyAudit(ctx, idCompany))) return jsonNoStore({ error: AUDIT_TRAIL_FORBIDDEN }, 403);
    return jsonNoStore(await signAuditReview(prisma, synerlinkPasswordVerifier(prisma), idCompany, body, ctx.actor), 201);
  } catch (error) {
    return errorResponse(error, 'auditoria-empresa:firmar');
  }
}
