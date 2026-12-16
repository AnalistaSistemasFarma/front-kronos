import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { prisma } from '../../../../lib/prisma';
import { WAREHOUSE_MODULE_NAME } from '../../../../lib/virtual-warehouse/constants';
import { hasCompanyAccess, parsePositiveId, type WarehouseCompanyAccess } from '../../../../lib/virtual-warehouse/rules';
import { getWarehouseAccessForUser } from '../../../../lib/virtual-warehouse/service';

/**
 * Shared context of /api/virtual-warehouses/**: the user always comes from the SESSION; the company
 * comes in the request (?company=) and is checked against the person's grants in THAT company.
 */
export const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' } as const;

export function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export interface WarehouseRequestContext {
  email: string;
  access: WarehouseCompanyAccess[];
}

export async function getWarehouseContext(): Promise<WarehouseRequestContext | NextResponse> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) return jsonNoStore({ error: 'No autorizado' }, 401);
  const access = await getWarehouseAccessForUser(prisma, email);
  return { email, access };
}

export function companyFromUrl(url: string): number | null {
  return parsePositiveId(new URL(url).searchParams.get('company'));
}

/** 400 without a company, 403 when the person lacks the subprocess in it; null when allowed. */
export function requireCompany(ctx: WarehouseRequestContext, idCompany: number | null): NextResponse | null {
  if (idCompany === null) return jsonNoStore({ error: 'Falta la empresa' }, 400);
  if (!hasCompanyAccess(ctx.access, idCompany)) {
    return jsonNoStore(
      { error: `No tiene el permiso ${WAREHOUSE_MODULE_NAME} en esta empresa. Lo asigna un administrador en Administración → Usuarios.` },
      403
    );
  }
  return null;
}

export function errorResponse(error: unknown, tag: string): NextResponse {
  console.error(`[virtual-warehouses/${tag}]`, error);
  return jsonNoStore({ error: `Error interno de ${WAREHOUSE_MODULE_NAME}` }, 500);
}
