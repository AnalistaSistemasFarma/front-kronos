import {
  bogotaDay,
  clarificationAlerts,
  currentTasks,
  requestLabel,
  type OverviewRow,
} from '../../lib/export-po-clarification/analytics';

export interface ExportSheet {
  name: string;
  headers: string[];
  rows: (string | number | null)[][];
}

export async function exportSheets(filename: string, sheets: ExportSheet[]): Promise<void> {
  const [excel, helper] = await Promise.all([import('exceljs'), import('../../lib/dashboard/excel/excelHelpers')]);
  const Workbook = excel.default?.Workbook ?? excel.Workbook;
  const workbook = new Workbook();
  for (const s of sheets) {
    helper.addDataSheet(
      workbook,
      s.name,
      s.headers.map((header, i) => ({ header, key: `c${i}`, width: Math.min(45, Math.max(16, header.length + 4)) })),
      s.rows.map((r) => Object.fromEntries(r.map((v, i) => [`c${i}`, v ?? ''])))
    );
  }
  await helper.downloadWorkbook(workbook, filename);
}

export async function exportClarifications(rows: OverviewRow[], duplicates: Map<number, string[]>): Promise<void> {
  const products: ExportSheet['rows'] = [];
  for (const r of rows) {
    for (const p of r.products) {
      const area = (name: string) =>
        p.areaValues
          .filter((v) => v.area === name)
          .map((v) => `${v.label}: ${v.value}`)
          .join('\n');
      products.push([
        requestLabel(r),
        r.po,
        r.customer,
        r.country,
        r.shipDate || 'Inmediato',
        p.itemCode,
        p.item,
        p.quantity,
        p.presentation,
        p.saleType,
        p.tender,
        p.labelMarking,
        p.cartonMarking,
        p.markingText,
        p.minShelfLife,
        p.holder,
        p.requirements,
        p.samples,
        area('Planeación'),
        area('Artes'),
        area('Compras'),
        area('Dirección Técnica'),
        area('Planta'),
        area('Garantía de Calidad'),
        r.status,
      ]);
    }
  }
  await exportSheets('aclaraciones-exterior.xlsx', [
    {
      name: 'Aclaraciones',
      headers: [
        'Solicitud',
        'Orden de compra',
        'Cliente',
        'País',
        'Incoterm',
        'Creada',
        'Despacho',
        'Elaboró',
        'Estado',
        'Área actual',
        'Responsable actual',
        'Tareas hechas',
        'Total tareas',
        'Alertas',
      ],
      rows: rows.map((r) => [
        requestLabel(r),
        r.po,
        r.customer,
        r.country,
        r.incoterm,
        bogotaDay(r.createdAt),
        r.shipDate || 'Inmediato',
        r.requester,
        r.status,
        r.open ? r.currentArea : '',
        currentTasks(r).map((t) => t.assignee || 'Sin responsable').join(', '),
        r.tasksDone,
        r.tasksTotal,
        clarificationAlerts(r, duplicates).map((a) => a.message).join('\n'),
      ]),
    },
    {
      name: 'Productos',
      headers: [
        'Solicitud',
        'Orden de compra',
        'Cliente',
        'País',
        'Despacho',
        'Código SAP',
        'Artículo',
        'Cantidad (unidades primarias)',
        'Presentación',
        'Tipo de venta',
        'Licitación',
        'Marcación etiqueta',
        'Marcación plegadiza',
        'Texto de marcación (GTIN, código ISSS, leyendas)',
        'Vida útil mínima requerida',
        'Titular del registro sanitario',
        'Requisitos adicionales',
        'Muestras',
        'Planeación',
        'Artes',
        'Compras',
        'Dirección Técnica',
        'Planta',
        'Garantía de Calidad',
        'Estado',
      ],
      rows: products,
    },
  ]);
}
