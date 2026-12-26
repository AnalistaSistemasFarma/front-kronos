import { NextResponse } from 'next/server';
import { NO_STORE, requireApiClientAdmin } from '@/lib/api-permissions/access';
import { inspectViewColumns } from '@/lib/nexo-gss/inspect';
import { isReportCompany, isReportViewName } from '@/lib/nexo-gss/rules';
import { brandText } from '../../../../../../lib/brand/config';

export const dynamic = 'force-dynamic';

/**
 * GET /api/administration/api-clients/report-views/columns?view=…&company=… (2026-11-30):
 * columns of the view, read from Nexo GSS («GET /admin/vistas/{Vista}/campos»).
 */
export async function GET(request: Request) {
  const admin = await requireApiClientAdmin();
  if (admin instanceof NextResponse) return admin;
  const params = new URL(request.url).searchParams;
  const view = params.get('view')?.trim() ?? '';
  const company = params.get('company') ?? '';
  if (!isReportViewName(view)) {
    return NextResponse.json(
      { error: 'Nombre de vista no válido: letras, números y _, y debe terminar en B1SLQuery' },
      { status: 400, headers: NO_STORE }
    );
  }
  if (!isReportCompany(company)) return NextResponse.json({ error: 'Elige la empresa' }, { status: 400, headers: NO_STORE });
  const result = await inspectViewColumns(view, company);
  switch (result.status) {
    case 'ok':
      return NextResponse.json({ columns: result.columns }, { headers: NO_STORE });
    case 'not_found':
      return NextResponse.json(
        { error: 'La vista no existe en esa empresa o no tiene filas para leer sus columnas.' },
        { status: 404, headers: NO_STORE }
      );
    case 'invalid':
      return NextResponse.json({ error: 'Nexo GSS no aceptó el nombre de la vista.' }, { status: 400, headers: NO_STORE });
    case 'not_configured':
      return NextResponse.json(
        { error: 'Falta configurar la conexión con Nexo GSS (SAP_API_URL y SAP_API_SYNERLINK_PRIVATE_KEY).' },
        { status: 503, headers: NO_STORE }
      );
    case 'unauthorized':
      return NextResponse.json(
        { error: brandText('Nexo GSS no aceptó la firma de SynerLink. Revise la llave pública en Nexo GSS.') },
        { status: 502, headers: NO_STORE }
      );
    default:
      return NextResponse.json({ error: 'No se pudo consultar Nexo GSS. Intenta de nuevo.' }, { status: 502, headers: NO_STORE });
  }
}
