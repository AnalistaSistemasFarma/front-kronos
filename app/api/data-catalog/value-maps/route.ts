import { NextRequest, NextResponse } from 'next/server';
import { getValueMap, removeValueMapRow, saveValueMap } from '../../../../lib/data-catalog/admin';
import { catalogAdminDeps, catalogErrorResponse, NO_STORE, sessionAdmin } from '../../../../lib/data-catalog/server';

export const dynamic = 'force-dynamic';

/**
 * Value maps of the data catalog (admin only, subprocess /process/data-catalog).
 *   GET    ?map=cost_factor -> { map, rows, companies, kinds }
 *   POST   { id?, mapKey, companyId|null, kind, sourceValue, targetValue } -> { id }
 *   DELETE ?id=N
 * Every change is logged in data_catalog_change_log and reloads the catalog in every process.
 */
export async function GET(request: NextRequest) {
  try {
    const admin = await sessionAdmin();
    if (!admin) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    return NextResponse.json(await getValueMap(catalogAdminDeps, admin, request.nextUrl.searchParams.get('map') ?? 'cost_factor'), { headers: NO_STORE });
  } catch (error) {
    return catalogErrorResponse(error, 'GET value-maps');
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await sessionAdmin();
    if (!admin) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const body = await request.json().catch(() => null);
    return NextResponse.json(await saveValueMap(catalogAdminDeps, admin, body), { headers: NO_STORE });
  } catch (error) {
    return catalogErrorResponse(error, 'POST value-maps');
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const admin = await sessionAdmin();
    if (!admin) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    await removeValueMapRow(catalogAdminDeps, admin, Number(request.nextUrl.searchParams.get('id')));
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    return catalogErrorResponse(error, 'DELETE value-maps');
  }
}
