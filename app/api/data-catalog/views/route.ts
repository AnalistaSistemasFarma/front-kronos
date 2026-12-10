import { NextRequest, NextResponse } from 'next/server';
import { listConnectionViews } from '../../../../lib/data-catalog/admin';
import { catalogAdminDeps, catalogErrorResponse, NO_STORE, sessionAdmin } from '../../../../lib/data-catalog/server';

export const dynamic = 'force-dynamic';

/** GET ?connection=kronos -> { views: ["dbo.vw_..."] } (allowlisted connections only). */
export async function GET(request: NextRequest) {
  try {
    const admin = await sessionAdmin();
    if (!admin) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const views = await listConnectionViews(catalogAdminDeps, admin, request.nextUrl.searchParams.get('connection') ?? '');
    return NextResponse.json({ views }, { headers: NO_STORE });
  } catch (error) {
    return catalogErrorResponse(error, 'GET views');
  }
}
