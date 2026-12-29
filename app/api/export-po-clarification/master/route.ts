import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { hasClarificationAccess } from '../../../../lib/export-po-clarification/access';
import { MASTER_SHEET, normalizeText, parseMasterSheet } from '../../../../lib/export-po-clarification/master';
import { MasterUnavailableError, masterSummary, replaceMaster } from '../../../../lib/export-po-clarification/masterDb';
import { getClarificationViewer } from '../../../../lib/export-po-clarification/overviewData';
import { withMssqlPool } from '../../../../lib/mssqlPool';

/**
 * Customer–product master of the export clarification (DATOS sheet of the export workbook).
 * GET  → how many rows it has and when it was loaded.
 * POST → multipart «file» (.xlsx with a DATOS sheet): replaces the whole master (the previous one is kept
 *        in export_customer_product_previous).
 * Reading requires the module access; replacing also the forecast edit permission (admin, Comercial
 * exterior or users of the flow).
 */

const MAX_BYTES = 15 * 1024 * 1024;

async function allowed(): Promise<{ email: string } | NextResponse> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  if (!(await hasClarificationAccess(email))) return NextResponse.json({ error: 'No tiene acceso a este módulo' }, { status: 403 });
  return { email };
}

export async function GET() {
  const who = await allowed();
  if (who instanceof NextResponse) return who;
  try {
    const [summary, viewer] = await withMssqlPool((pool) => Promise.all([masterSummary(pool), getClarificationViewer(pool, who.email)]));
    return NextResponse.json({ installed: true, canReplace: viewer.canEditForecast, ...summary }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    if (err instanceof MasterUnavailableError) return NextResponse.json({ installed: false, rows: 0, customers: 0, loadedAt: null, loadedBy: null });
    console.error('Error reading the customer-product master:', err);
    return NextResponse.json({ error: 'No se pudo leer el maestro' }, { status: 500 });
  }
}

/** Cell values of each row as a plain array (exceljs rows are 1-based and sparse). */
function sheetRows(ws: { eachRow: (opts: { includeEmpty: boolean }, cb: (row: { values: unknown }) => void) => void }): unknown[][] {
  const out: unknown[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const values = Array.isArray(row.values) ? row.values : [];
    out.push(Array.from({ length: Math.max(0, values.length - 1) }, (_, i) => values[i + 1]));
  });
  return out;
}

export async function POST(req: Request) {
  const who = await allowed();
  if (who instanceof NextResponse) return who;
  try {
    const viewer = await withMssqlPool((pool) => getClarificationViewer(pool, who.email));
    if (!viewer.canEditForecast) return NextResponse.json({ error: 'No tiene permiso para reemplazar el maestro' }, { status: 403 });
    const form = await req.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File)) return NextResponse.json({ error: 'Adjunte el archivo de Excel.' }, { status: 400 });
    if (!/\.xlsx$/i.test(file.name)) return NextResponse.json({ error: 'El archivo debe ser .xlsx.' }, { status: 400 });
    if (file.size > MAX_BYTES) return NextResponse.json({ error: 'El archivo supera 15 MB.' }, { status: 400 });

    const { default: ExcelJS } = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(await file.arrayBuffer());
    } catch {
      return NextResponse.json({ error: 'No se pudo leer el Excel. Verifique que no esté dañado ni protegido.' }, { status: 400 });
    }
    // The sheet is usually hidden in the workbook; it is found by name.
    const ws = wb.worksheets.find((w) => normalizeText(w.name) === MASTER_SHEET);
    if (!ws) return NextResponse.json({ error: `El Excel no tiene la hoja ${MASTER_SHEET}.` }, { status: 400 });

    const { rows, problems } = parseMasterSheet(sheetRows(ws));
    if (rows.length === 0) return NextResponse.json({ error: problems[0] ?? 'La hoja DATOS no tiene filas.', problems }, { status: 400 });

    const saved = await withMssqlPool((pool) => replaceMaster(pool, rows, who.email));
    const summary = await withMssqlPool((pool) => masterSummary(pool));
    return NextResponse.json({ saved, problems: problems.slice(0, 50), canReplace: true, ...summary });
  } catch (err) {
    if (err instanceof MasterUnavailableError) return NextResponse.json({ error: err.message }, { status: 503 });
    console.error('Error loading the customer-product master:', err);
    return NextResponse.json({ error: 'No se pudo cargar el maestro' }, { status: 500 });
  }
}
