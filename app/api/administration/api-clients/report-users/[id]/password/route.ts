import { NextResponse } from 'next/server';
import { NO_STORE, requireApiClientAdmin } from '@/lib/api-permissions/access';
import { parseRouteId } from '@/lib/api-permissions/rules';
import { reportErrorResponse } from '@/lib/nexo-gss/admin';
import { resetReportUserPassword } from '@/lib/nexo-gss/db';
import { newReportPassword } from '@/lib/nexo-gss/password';

export const dynamic = 'force-dynamic';

/**
 * POST /api/administration/api-clients/report-users/[id]/password — contraseña nueva (2026-11-30).
 * Se devuelve UNA vez en esta respuesta; la anterior deja de servir cuando Nexo GSS descarga la
 * configuración (menos de 1 minuto).
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireApiClientAdmin();
  if (admin instanceof NextResponse) return admin;
  try {
    const id = parseRouteId((await params).id);
    if (!id) return NextResponse.json({ error: 'Usuario no válido' }, { status: 400, headers: NO_STORE });
    const { password, hash } = await newReportPassword();
    const updated = await resetReportUserPassword(id, hash, admin.email);
    if (!updated) return NextResponse.json({ error: 'Usuario no encontrado' }, { status: 404, headers: NO_STORE });
    return NextResponse.json({ password }, { headers: NO_STORE });
  } catch (error) {
    return reportErrorResponse(error, 'user:password', 'Ya existe un usuario de reportes con ese nombre');
  }
}
