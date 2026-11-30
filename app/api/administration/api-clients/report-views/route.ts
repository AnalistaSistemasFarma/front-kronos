import { NextResponse } from 'next/server';
import { NO_STORE, readJsonBody, requireApiClientAdmin } from '@/lib/api-permissions/access';
import { SAP_API_COMPANIES } from '@/lib/api-permissions/subject-rules';
import { reportErrorResponse } from '@/lib/nexo-gss/admin';
import { createReportView, listReportUsers, listReportViews } from '@/lib/nexo-gss/db';
import { parseReportViewBody } from '@/lib/nexo-gss/rules';

export const dynamic = 'force-dynamic';

const DUPLICATE = 'Ya existe una vista con ese nombre';

/**
 * GET /api/administration/api-clients/report-views → { views, users, companies } (2026-11-30):
 * vistas que publica Nexo GSS y usuarios de reportes. Nunca devuelve hashes ni contraseñas.
 */
export async function GET() {
  const admin = await requireApiClientAdmin();
  if (admin instanceof NextResponse) return admin;
  try {
    const [views, users] = await Promise.all([listReportViews(), listReportUsers()]);
    return NextResponse.json({ views, users, companies: SAP_API_COMPANIES }, { headers: NO_STORE });
  } catch (error) {
    return reportErrorResponse(error, 'list', DUPLICATE);
  }
}

/** POST — crea una vista { name, company, fields, order, active? }. */
export async function POST(request: Request) {
  const admin = await requireApiClientAdmin();
  if (admin instanceof NextResponse) return admin;
  try {
    const parsed = parseReportViewBody(await readJsonBody(request));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400, headers: NO_STORE });
    const id = await createReportView(parsed.value, admin.email);
    return NextResponse.json({ id }, { status: 201, headers: NO_STORE });
  } catch (error) {
    return reportErrorResponse(error, 'view:create', DUPLICATE);
  }
}
