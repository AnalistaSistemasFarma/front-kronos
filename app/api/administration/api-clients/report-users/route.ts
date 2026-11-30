import { NextResponse } from 'next/server';
import { NO_STORE, readJsonBody, requireApiClientAdmin } from '@/lib/api-permissions/access';
import { reportErrorResponse } from '@/lib/nexo-gss/admin';
import { createReportUser } from '@/lib/nexo-gss/db';
import { newReportPassword } from '@/lib/nexo-gss/password';
import { parseReportUserCreateBody } from '@/lib/nexo-gss/rules';

export const dynamic = 'force-dynamic';

/**
 * POST /api/administration/api-clients/report-users — crea un usuario de reportes
 * { name, company, viewIds } (2026-11-30). La contraseña se genera aquí y se devuelve UNA vez
 * en esta respuesta; la base solo guarda su hash bcrypt.
 */
export async function POST(request: Request) {
  const admin = await requireApiClientAdmin();
  if (admin instanceof NextResponse) return admin;
  try {
    const parsed = parseReportUserCreateBody(await readJsonBody(request));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400, headers: NO_STORE });
    const { password, hash } = await newReportPassword();
    const id = await createReportUser(parsed.value, hash, admin.email);
    return NextResponse.json({ id, password }, { status: 201, headers: NO_STORE });
  } catch (error) {
    return reportErrorResponse(error, 'user:create', 'Ya existe un usuario de reportes con ese nombre');
  }
}
