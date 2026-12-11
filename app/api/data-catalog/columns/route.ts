import { NextRequest, NextResponse } from 'next/server';
import { introspect } from '../../../../lib/data-catalog/admin';
import { catalogAdminDeps, catalogErrorResponse, NO_STORE, sessionAdmin } from '../../../../lib/data-catalog/server';

export const dynamic = 'force-dynamic';

/** GET ?connection=kronos&object=dbo.vw_x -> { columns, suggested } (sys.columns of the view). */
export async function GET(request: NextRequest) {
  try {
    const admin = await sessionAdmin();
    if (!admin) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const q = request.nextUrl.searchParams;
    return NextResponse.json(await introspect(catalogAdminDeps, admin, q.get('connection') ?? '', q.get('object') ?? ''), { headers: NO_STORE });
  } catch (error) {
    return catalogErrorResponse(error, 'GET columns');
  }
}
