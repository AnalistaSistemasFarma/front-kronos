import { NextResponse } from 'next/server';
import { NO_STORE, readJsonBody, requireApiClientAdmin } from '@/lib/api-permissions/access';
import { parseRouteId } from '@/lib/api-permissions/rules';
import { reportErrorResponse } from '@/lib/nexo-gss/admin';
import { replaceReportViewPeople } from '@/lib/nexo-gss/db';

export const dynamic = 'force-dynamic';

const USER_ID = /^[A-Za-z0-9_-]{1,120}$/;

/**
 * PUT /api/administration/api-clients/report-views/[id]/people — { userIds: string[] }
 * SynerLink people ([user]) who may see this published view inside SynerLink.
 * Returns { ok, userIds, people } so the UI can confirm persistence.
 */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireApiClientAdmin();
  if (admin instanceof NextResponse) return admin;
  try {
    const id = parseRouteId((await params).id);
    if (!id) return NextResponse.json({ error: 'Vista no válida' }, { status: 400, headers: NO_STORE });
    const body = await readJsonBody(request);
    const raw = body && typeof body === 'object' ? (body as { userIds?: unknown }).userIds : null;
    if (!Array.isArray(raw)) {
      return NextResponse.json({ error: 'Indique la lista de personas (userIds)' }, { status: 400, headers: NO_STORE });
    }
    if (raw.length > 200) {
      return NextResponse.json({ error: 'Demasiadas personas (máximo 200)' }, { status: 400, headers: NO_STORE });
    }
    const userIds: string[] = [];
    for (const item of raw) {
      if (typeof item !== 'string' || !USER_ID.test(item.trim())) {
        return NextResponse.json({ error: 'Hay un id de persona no válido' }, { status: 400, headers: NO_STORE });
      }
      userIds.push(item.trim());
    }
    const result = await replaceReportViewPeople(id, userIds, admin.email);
    if (!result.ok) return NextResponse.json({ error: 'Vista no encontrada' }, { status: 404, headers: NO_STORE });
    return NextResponse.json(
      { ok: true, userIds: result.userIds, people: result.people, count: result.people.length },
      { headers: NO_STORE }
    );
  } catch (error) {
    return reportErrorResponse(error, 'view:people', 'No se pudo guardar las personas');
  }
}
