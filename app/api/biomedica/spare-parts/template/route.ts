import { NextResponse } from 'next/server';
import { SPARE_PART_COLUMNS, SPARE_PARTS_TEMPLATE_NAME } from '../../../../../lib/biomedica/spareParts';
import { buildTemplate } from '../../../../../lib/biomedica/sheetImport';
import { NO_STORE, errorResponse } from '../../../sgc/_lib/context';
import { biomedContext } from '../../_acceso';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET ?company= — Excel template (spare-parts). */
export async function GET(request: Request) {
  try {
    const c = await biomedContext(request, new URL(request.url).searchParams.get('company'));
    if (c instanceof Response) return c;
    const bytes = await buildTemplate({
      sheet: 'Repuestos',
      title: `Repuestos e insumos de Ingeniería biomédica · ${c.access.companyName}`,
      notes: ['Una fila por repuesto o insumo.', 'Si el código ya existe, la fila actualiza sus datos; la existencia solo cambia con entradas, salidas y ajustes.', 'Al cargar, primero se SIMULA. No se escribe nada hasta Cargar.'],
      columns: SPARE_PART_COLUMNS,
      examples: [['Repuesto', 'BAT-001', 'Batería bomba de infusión', 'unidad', 'BeneFusion VP5', 'Estante A2', '10', '3', '']],
    });
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: { ...NO_STORE, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${SPARE_PARTS_TEMPLATE_NAME}"` },
    });
  } catch (error) {
    return errorResponse(error, 'biomedica:spare-parts:template');
  }
}
