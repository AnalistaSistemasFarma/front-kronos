import { NextRequest, NextResponse } from 'next/server';
import { accessOptions, canManageCatalog, findUsers } from '../../../../lib/data-catalog/db';
import { catalogErrorResponse, NO_STORE, sessionAdmin } from '../../../../lib/data-catalog/server';

export const dynamic = 'force-dynamic';

/** GET ?q=texto -> { users } ; GET -> { companies, departments, subprocesses } (access editor). */
export async function GET(request: NextRequest) {
  try {
    const admin = await sessionAdmin();
    if (!admin) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    if (!(await canManageCatalog(admin.email))) return NextResponse.json({ error: 'Sin permiso' }, { status: 403, headers: NO_STORE });
    const q = (request.nextUrl.searchParams.get('q') ?? '').trim();
    if (q) return NextResponse.json({ users: q.length < 2 ? [] : await findUsers(q.slice(0, 60)) }, { headers: NO_STORE });
    return NextResponse.json(await accessOptions(), { headers: NO_STORE });
  } catch (error) {
    return catalogErrorResponse(error, 'GET options');
  }
}
