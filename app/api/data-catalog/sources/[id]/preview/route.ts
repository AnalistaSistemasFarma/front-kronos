import { NextRequest, NextResponse } from 'next/server';
import { previewAsUser } from '../../../../../../lib/data-catalog/admin';
import { catalogAdminDeps, catalogErrorResponse, NO_STORE, parseSourceId, sessionAdmin } from '../../../../../../lib/data-catalog/server';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

/** POST { email, view?, role? } -> rows the person would see (max 20). "Ver como usuario". */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const admin = await sessionAdmin();
    if (!admin) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseSourceId((await params).id);
    if (!id) return NextResponse.json({ error: 'Origen inválido' }, { status: 400, headers: NO_STORE });
    const body = await request.json().catch(() => null);
    return NextResponse.json(await previewAsUser(catalogAdminDeps, admin, id, body), { headers: NO_STORE });
  } catch (error) {
    return catalogErrorResponse(error, 'POST preview');
  }
}
