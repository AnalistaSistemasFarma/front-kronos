import { prisma } from '@/lib/prisma';
import { addSharedAccount, listSharedAccounts } from '@/lib/sgc/db/sharedAccounts';
import { companyAccess, errorResponse, getSgcRequestContext, jsonNoStore, parseCompanyParam, readJson } from '@/app/api/sgc/_lib/context';

export const dynamic = 'force-dynamic';

/**
 * GET /api/sgc/shared-accounts?company=3 — shared (non-personal) accounts of
 * the company, with their history (COD-09, URS-ACC-01). POST { company, email,
 * reason } — Quality marks an email as shared: from then on it only reads the SGC.
 */
export async function GET(request: Request) {
  try {
    const ctx = await getSgcRequestContext(request);
    if (ctx instanceof Response) return ctx;
    const idCompany = parseCompanyParam(request.url);
    if (!idCompany) return jsonNoStore({ error: 'Falta la empresa' }, 400);
    if (!companyAccess(ctx, idCompany, 'canQuality')) return jsonNoStore({ error: 'Solo Aseguramiento de Calidad consulta las cuentas compartidas' }, 403);
    return jsonNoStore({ accounts: await listSharedAccounts(prisma, idCompany) });
  } catch (error) {
    return errorResponse(error, 'shared-accounts');
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await getSgcRequestContext(request);
    if (ctx instanceof Response) return ctx;
    const body = await readJson(request);
    const idCompany = Number(body?.company);
    if (!body || !Number.isInteger(idCompany) || idCompany < 1) return jsonNoStore({ error: 'Petición inválida' }, 400);
    if (!companyAccess(ctx, idCompany, 'canQuality')) return jsonNoStore({ error: 'Solo Aseguramiento de Calidad registra cuentas compartidas' }, 403);
    return jsonNoStore(await addSharedAccount(prisma, idCompany, body, ctx.actor), 201);
  } catch (error) {
    return errorResponse(error, 'shared-accounts');
  }
}
