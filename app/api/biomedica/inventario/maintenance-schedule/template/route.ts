import { NextResponse } from 'next/server';
import { SCHEDULE_COLUMNS, SCHEDULE_TEMPLATE_NAME } from '../../../../../../lib/biomedica/bulkOperations';
import { buildTemplate } from '../../../../../../lib/biomedica/sheetImport';
import { NO_STORE, errorResponse } from '../../../../sgc/_lib/context';
import { biomedInventoryContext } from '../../../_acceso';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET ?company= — Excel template (maintenance-schedule). */
export async function GET(request: Request) {
  try {
    const c = await biomedInventoryContext(request, new URL(request.url).searchParams.get('company'));
    if (c instanceof Response) return c;
    const bytes = await buildTemplate({
      sheet: 'Programacion',
      title: `Programación de mantenimientos · ${c.access.companyName}`,
      notes: ['Una fila por equipo: la serie y la fecha en que le toca el mantenimiento.', 'Opcional: la periodicidad del preventivo en meses.', 'Al cargar, primero se SIMULA: verá qué filas tienen error. No se escribe nada hasta Cargar.'],
      columns: SCHEDULE_COLUMNS,
      examples: [['S-000123', '2027-01-15', '6']],
    });
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: { ...NO_STORE, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${SCHEDULE_TEMPLATE_NAME}"` },
    });
  } catch (error) {
    return errorResponse(error, 'biomedica:maintenance-schedule:template');
  }
}
