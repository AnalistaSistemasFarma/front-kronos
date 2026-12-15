import { prisma } from '../../../../../../lib/prisma';
import { SCHEDULE_COLUMNS, importSchedule } from '../../../../../../lib/biomedica/bulkOperations';
import { MAX_IMPORT_BYTES, readSheet } from '../../../../../../lib/biomedica/sheetImport';
import { createSgcMailer } from '../../../../../../lib/sgc/email';
import { errorResponse, jsonNoStore } from '../../../../sgc/_lib/context';
import { biomedInventoryContext } from '../../../_acceso';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/** POST multipart: company, file (.xlsx), mode (simulate | apply). «simulate» writes nothing; «apply» simulates again and writes all or nothing. */
export async function POST(request: Request) {
  try {
    if (Number(request.headers.get('content-length') || 0) > MAX_IMPORT_BYTES + 256 * 1024) return jsonNoStore({ error: 'El archivo debe pesar máximo 15 MB.' }, 413);
    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    const c = await biomedInventoryContext(request, form?.get('company'));
    if (c instanceof Response) return c;
    if (!(file instanceof Blob)) return jsonNoStore({ error: 'Cargue el archivo.' }, 400);
    const { rows, sheet } = await readSheet(new Uint8Array(await file.arrayBuffer()), SCHEDULE_COLUMNS, 'la programación');
    const result = await importSchedule(prisma, c.access, rows, form?.get('mode') === 'apply', c.actor, { reason: form?.get('reason'), mailer: createSgcMailer() });
    return jsonNoStore({ sheet, ...result });
  } catch (error) {
    return errorResponse(error, 'biomedica:maintenance-schedule:import');
  }
}
