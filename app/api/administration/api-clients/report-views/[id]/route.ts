import { NextResponse } from 'next/server';
import { NO_STORE, readJsonBody, requireApiClientAdmin } from '@/lib/api-permissions/access';
import { parseRouteId } from '@/lib/api-permissions/rules';
import { reportErrorResponse } from '@/lib/nexo-gss/admin';
import { updateReportView } from '@/lib/nexo-gss/db';
import { parseReportViewBody } from '@/lib/nexo-gss/rules';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/administration/api-clients/report-views/[id] — guarda la vista completa
 * { name, company, fields, order, active } (también para activar o desactivar).
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireApiClientAdmin();
  if (admin instanceof NextResponse) return admin;
  try {
    const id = parseRouteId((await params).id);
    if (!id) return NextResponse.json({ error: 'Vista no válida' }, { status: 400, headers: NO_STORE });
    const parsed = parseReportViewBody(await readJsonBody(request));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400, headers: NO_STORE });
    const updated = await updateReportView(id, parsed.value, admin.email);
    if (!updated) return NextResponse.json({ error: 'Vista no encontrada' }, { status: 404, headers: NO_STORE });
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    return reportErrorResponse(error, 'view:update', 'Ya existe una vista con ese nombre');
  }
}
