import { NextRequest, NextResponse } from 'next/server';
import { sourceHistory } from '../../../../../../lib/data-catalog/admin';
import { catalogAdminDeps, catalogErrorResponse, NO_STORE, parseSourceId, sessionAdmin } from '../../../../../../lib/data-catalog/server';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

/** GET -> { changes } (last 100 changes of the source, newest first). */
export async function GET(_request: NextRequest, { params }: Ctx) {
  try {
    const admin = await sessionAdmin();
    if (!admin) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseSourceId((await params).id);
    if (!id) return NextResponse.json({ error: 'Origen inválido' }, { status: 400, headers: NO_STORE });
    return NextResponse.json({ changes: await sourceHistory(catalogAdminDeps, admin, id) }, { headers: NO_STORE });
  } catch (error) {
    return catalogErrorResponse(error, 'GET history');
  }
}
