import { NextResponse } from 'next/server';
import { dbErrorDetail } from '../../../../../lib/it-dashboard/dbError';
import { findAllowedCompany } from '../../../../../lib/it-dashboard/internetDb';
import { isBaselineSection, parseImportIds, validateBaselineInput, type BaselineInput } from '../../../../../lib/it-dashboard/softwareBaseline';
import {
  createBaseline,
  deleteBaseline,
  importBaseline,
  listBaseline,
  updateBaseline,
} from '../../../../../lib/it-dashboard/softwareBaselineDb';
import { NO_STORE, itDashboardUser, positiveId } from '../../_guard';

export const dynamic = 'force-dynamic';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const DUPLICATE = 'Ese software ya está en la sección para esa empresa.';

/** Validated body, or the 400 response. */
async function readInput(body: unknown): Promise<BaselineInput | NextResponse> {
  const v = validateBaselineInput(body);
  if (!v.ok) return bad(v.error);
  if (v.value.companyId != null && (await findAllowedCompany(v.value.companyId)) == null) return bad('Empresa no encontrada.');
  return v.value;
}

function failure(method: string, err: unknown, error: string) {
  console.error(`Error ${method} /api/it-dashboard/software/baseline:`, err);
  return NextResponse.json({ error, detail: dbErrorDetail(err) }, { status: 500 });
}

/** GET ?company=N — reference software of one company (plus the general one) or of all. */
export async function GET(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const companyId = positiveId(new URL(req.url).searchParams.get('company'));
    return NextResponse.json({ items: await listBaseline(companyId) }, { headers: NO_STORE });
  } catch (err) {
    return failure('GET', err, 'No se pudo cargar la línea base.');
  }
}

/** POST { section, name, … } registers · POST { action: 'import', section, softwareIds } copies registered software. */
export async function POST(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (body?.action === 'import') {
      if (!isBaselineSection(body.section)) return bad('Elija la sección.');
      const ids = parseImportIds(body.softwareIds);
      if (!ids) return bad('Elija entre 1 y 200 registros para importar.');
      return NextResponse.json(await importBaseline(body.section, ids, user), { headers: NO_STORE });
    }
    const input = await readInput(body);
    if (input instanceof NextResponse) return input;
    if ((await createBaseline(input, user)) === 'duplicate') return bad(DUPLICATE, 409);
    return NextResponse.json({ ok: true }, { status: 201, headers: NO_STORE });
  } catch (err) {
    return failure('POST', err, 'No se pudo guardar en la línea base.');
  }
}

/** PUT { id, section, name, … } — edits a record. */
export async function PUT(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const id = positiveId(String(body?.id ?? ''));
    if (id == null) return bad('Registro inválido.');
    const input = await readInput(body);
    if (input instanceof NextResponse) return input;
    const r = await updateBaseline(id, input, user);
    if (r === 'duplicate') return bad(DUPLICATE, 409);
    if (r === 'not-found') return bad('Registro no encontrado.', 404);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return failure('PUT', err, 'No se pudo guardar en la línea base.');
  }
}

/** DELETE ?id=N — removes a record; the software registered for the company is not touched. */
export async function DELETE(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const id = positiveId(new URL(req.url).searchParams.get('id'));
    if (id == null) return bad('Registro inválido.');
    if (!(await deleteBaseline(id))) return bad('Registro no encontrado.', 404);
    console.info(`[it-dashboard] baseline software ${id} deleted by ${user}`);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return failure('DELETE', err, 'No se pudo eliminar el registro.');
  }
}
