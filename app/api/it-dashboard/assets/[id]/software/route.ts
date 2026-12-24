import { NextResponse } from 'next/server';
import { MAX_DUPLICATE_ASSETS, MAX_DUPLICATE_ITEMS, hasSoftwareType, parseIdList } from '../../../../../../lib/it-dashboard/assetSoftware';
import {
  createAssetSoftware,
  deleteAssetSoftware,
  duplicateAssetSoftware,
  importAssetSoftware,
  listAssetSoftware,
  listSoftwareTargets,
  updateAssetSoftware,
} from '../../../../../../lib/it-dashboard/assetSoftwareDb';
import { dbErrorDetail } from '../../../../../../lib/it-dashboard/dbError';
import { loadAllowedCompanies } from '../../../../../../lib/it-dashboard/internetDb';
import { loadAssetTypeName } from '../../../../../../lib/it-dashboard/serverDb';
import { isBaselineSection, parseImportIds, validateBaselineInput } from '../../../../../../lib/it-dashboard/softwareBaseline';
import { NO_STORE, itDashboardUser, positiveId } from '../../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const DUPLICATE = 'Ese software ya está en la sección de este activo.';

/** Session, permission and asset type (servers and computers only). */
async function guard(ctx: Ctx): Promise<{ user: string; assetId: number } | NextResponse> {
  const user = await itDashboardUser();
  if (user instanceof NextResponse) return user;
  const assetId = positiveId((await ctx.params).id);
  if (assetId == null) return bad('Activo inválido.');
  const asset = await loadAssetTypeName(assetId);
  if (!asset) return bad('Activo no encontrado.', 404);
  if (!hasSoftwareType(asset.type)) return bad('El software asociado aplica a servidores y equipos de cómputo.');
  return { user, assetId };
}

/** The asset gives the company, so a company in the body is ignored. */
const readInput = (body: Record<string, unknown> | null) => validateBaselineInput({ ...body, companyId: '' });

function failure(method: string, err: unknown, error: string) {
  console.error(`Error ${method} asset software:`, err);
  return NextResponse.json({ error, detail: dbErrorDetail(err) }, { status: 500 });
}

/** GET → software of the asset and companies to import from · GET ?targets=1 → assets that can receive a copy. */
export async function GET(req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    if (new URL(req.url).searchParams.get('targets') === '1') {
      return NextResponse.json({ targets: await listSoftwareTargets(g.assetId) }, { headers: NO_STORE });
    }
    const [items, companies] = await Promise.all([listAssetSoftware(g.assetId), loadAllowedCompanies()]);
    return NextResponse.json({ items, companies }, { headers: NO_STORE });
  } catch (err) {
    return failure('GET', err, 'No se pudo cargar el software del activo.');
  }
}

/**
 * POST { section, name, … } registers
 * POST { action: 'import', section, softwareIds } copies registered software of any company
 * POST { action: 'duplicate', itemIds, assetIds } copies software of this asset to others
 */
export async function POST(req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (body?.action === 'import') {
      if (!isBaselineSection(body.section)) return bad('Elija la sección.');
      const ids = parseImportIds(body.softwareIds);
      if (!ids) return bad('Elija entre 1 y 200 registros para importar.');
      return NextResponse.json(await importAssetSoftware(g.assetId, body.section, ids, g.user), { headers: NO_STORE });
    }
    if (body?.action === 'duplicate') {
      const itemIds = parseIdList(body.itemIds, MAX_DUPLICATE_ITEMS);
      if (!itemIds) return bad('Elija el software que se va a copiar.');
      const assetIds = parseIdList(body.assetIds, MAX_DUPLICATE_ASSETS);
      if (!assetIds) return bad(`Elija entre 1 y ${MAX_DUPLICATE_ASSETS} activos de destino.`);
      const r = await duplicateAssetSoftware(g.assetId, itemIds, assetIds, g.user);
      if (!r.assets) return bad('Ninguno de los activos elegidos puede recibir la copia.');
      console.info(`[it-dashboard] software of asset ${g.assetId} copied to ${r.assets} assets by ${g.user}`);
      return NextResponse.json(r, { headers: NO_STORE });
    }
    const v = readInput(body);
    if (!v.ok) return bad(v.error);
    if ((await createAssetSoftware(g.assetId, v.value, g.user)) === 'duplicate') return bad(DUPLICATE, 409);
    return NextResponse.json({ ok: true }, { status: 201, headers: NO_STORE });
  } catch (err) {
    return failure('POST', err, 'No se pudo guardar el software del activo.');
  }
}

/** PUT { id, section, name, … } — edits a record of the asset. */
export async function PUT(req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const id = positiveId(String(body?.id ?? ''));
    if (id == null) return bad('Registro inválido.');
    const v = readInput(body);
    if (!v.ok) return bad(v.error);
    const r = await updateAssetSoftware(g.assetId, id, v.value, g.user);
    if (r === 'duplicate') return bad(DUPLICATE, 409);
    if (r === 'not-found') return bad('Registro no encontrado.', 404);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return failure('PUT', err, 'No se pudo guardar el software del activo.');
  }
}

/** DELETE ?id=N — removes a record of this asset only; copies in other assets stay. */
export async function DELETE(req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    const id = positiveId(new URL(req.url).searchParams.get('id'));
    if (id == null) return bad('Registro inválido.');
    if (!(await deleteAssetSoftware(g.assetId, id))) return bad('Registro no encontrado.', 404);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return failure('DELETE', err, 'No se pudo eliminar el registro.');
  }
}
