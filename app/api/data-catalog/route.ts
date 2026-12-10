import { NextRequest, NextResponse } from 'next/server';
import { canManageCatalog } from '../../../lib/data-catalog/db';
import { createCatalogSource, listSources } from '../../../lib/data-catalog/admin';
import { catalogAdminDeps, catalogErrorResponse, NO_STORE, sessionAdmin } from '../../../lib/data-catalog/server';

export const dynamic = 'force-dynamic';

/**
 * "Catálogo de datos" (admin only, subprocess /process/data-catalog).
 *   GET  ?check=1 -> { allowed }  (shows or hides the tab)
 *   GET           -> { sources, codeOnly, connections, derivations }
 *   POST { key, label, ownerArea, connection, object, dateColumn, ... } -> { id }  (inactive, suggested fields, no row rules)
 */
export async function GET(request: NextRequest) {
  try {
    const admin = await sessionAdmin();
    if (request.nextUrl.searchParams.get('check') === '1') {
      return NextResponse.json({ allowed: admin ? await canManageCatalog(admin.email) : false }, { headers: NO_STORE });
    }
    if (!admin) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    return NextResponse.json(await listSources(catalogAdminDeps, admin), { headers: NO_STORE });
  } catch (error) {
    return catalogErrorResponse(error, 'GET');
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await sessionAdmin();
    if (!admin) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const body = await request.json().catch(() => null);
    return NextResponse.json(await createCatalogSource(catalogAdminDeps, admin, body), { status: 201, headers: NO_STORE });
  } catch (error) {
    return catalogErrorResponse(error, 'POST');
  }
}
