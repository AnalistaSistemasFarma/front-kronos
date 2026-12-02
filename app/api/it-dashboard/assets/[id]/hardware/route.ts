import { NextResponse } from 'next/server';
import {
  isPortAssetType,
  isPrinterType,
  validateExtra,
  validatePort,
  validateSupply,
} from '../../../../../../lib/it-dashboard/hardwareExtras';
import {
  createPort,
  createSupply,
  deleteAllPorts,
  deletePort,
  deleteSupply,
  generatePorts,
  listPorts,
  listSupplies,
  loadExtra,
  saveExtra,
  updatePort,
} from '../../../../../../lib/it-dashboard/hardwareExtrasDb';
import { loadAssetTypeName } from '../../../../../../lib/it-dashboard/serverDb';
import { NO_STORE, itDashboardUser, positiveId } from '../../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };
type Section = 'extra' | 'supplies' | 'ports';

async function guard(ctx: Ctx): Promise<{ email: string; assetId: number; type: string | null } | NextResponse> {
  const user = await itDashboardUser();
  if (user instanceof NextResponse) return user;
  const assetId = positiveId((await ctx.params).id);
  if (assetId == null) return NextResponse.json({ error: 'Activo inválido.' }, { status: 400 });
  const asset = await loadAssetTypeName(assetId);
  if (!asset) return NextResponse.json({ error: 'Activo no encontrado.' }, { status: 404 });
  return { email: user, assetId, type: asset.type };
}

function sectionOf(req: Request, type: string | null): Section | NextResponse {
  const s = new URL(req.url).searchParams.get('section');
  if (s === 'extra') return s;
  if (s === 'supplies') {
    return isPrinterType(type) ? s : NextResponse.json({ error: 'Las compras de insumos aplican a impresoras.' }, { status: 400 });
  }
  if (s === 'ports') {
    return isPortAssetType(type) ? s : NextResponse.json({ error: 'Los puertos aplican a switch y DVR.' }, { status: 400 });
  }
  return NextResponse.json({ error: 'Sección inválida.' }, { status: 400 });
}

async function payload(section: Section, assetId: number) {
  if (section === 'extra') return { extra: await loadExtra(assetId) };
  if (section === 'supplies') return { supplies: await listSupplies(assetId) };
  return { ports: await listPorts(assetId) };
}

/** GET ?section=extra|supplies|ports — depreciation / warranty settings, supply purchases or ports. */
export async function GET(req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    const section = sectionOf(req, g.type);
    if (section instanceof NextResponse) return section;
    return NextResponse.json(await payload(section, g.assetId), { headers: NO_STORE });
  } catch (err) {
    console.error('Error GET asset hardware:', err);
    return NextResponse.json({ error: 'No se pudo cargar la información.' }, { status: 500 });
  }
}

/**
 * POST ?section=supplies { purchaseDate, item, reference, quantity, cost, provider, notes }
 * POST ?section=ports { portNumber, connectedTo, vlan, status, notes } or { generate: N }
 */
export async function POST(req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    const section = sectionOf(req, g.type);
    if (section instanceof NextResponse) return section;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (section === 'supplies') {
      const v = validateSupply(body);
      if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
      await createSupply(g.assetId, v.value, g.email);
    } else if (section === 'ports') {
      if (body?.generate != null) {
        const n = Number(body.generate);
        if (!Number.isInteger(n) || n < 1 || n > 96) return NextResponse.json({ error: 'Entre 1 y 96 puertos.' }, { status: 400 });
        await generatePorts(g.assetId, n, g.email);
      } else {
        const v = validatePort(body);
        if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
        await createPort(g.assetId, v.value, g.email);
      }
    } else {
      return NextResponse.json({ error: 'Use PUT para esta sección.' }, { status: 400 });
    }
    return NextResponse.json(await payload(section, g.assetId), { status: 201, headers: NO_STORE });
  } catch (err) {
    console.error('Error POST asset hardware:', err);
    return NextResponse.json({ error: 'No se pudo guardar.' }, { status: 500 });
  }
}

/** PUT ?section=extra { usefulLifeMonths, warrantyMonths } · PUT ?section=ports&item=N { port fields } */
export async function PUT(req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    const section = sectionOf(req, g.type);
    if (section instanceof NextResponse) return section;
    const body = await req.json().catch(() => null);
    if (section === 'extra') {
      const v = validateExtra(body);
      if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
      await saveExtra(g.assetId, v.value, g.email);
    } else if (section === 'ports') {
      const id = positiveId(new URL(req.url).searchParams.get('item'));
      if (id == null) return NextResponse.json({ error: 'Puerto inválido.' }, { status: 400 });
      const v = validatePort(body);
      if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
      if (!(await updatePort(g.assetId, id, v.value, g.email))) return NextResponse.json({ error: 'Puerto no encontrado.' }, { status: 404 });
    } else {
      return NextResponse.json({ error: 'Operación no válida.' }, { status: 400 });
    }
    return NextResponse.json(await payload(section, g.assetId), { headers: NO_STORE });
  } catch (err) {
    console.error('Error PUT asset hardware:', err);
    return NextResponse.json({ error: 'No se pudo guardar.' }, { status: 500 });
  }
}

/** DELETE ?section=supplies|ports&item=N · DELETE ?section=ports&all=1 (every port of the asset) */
export async function DELETE(req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    const section = sectionOf(req, g.type);
    if (section instanceof NextResponse) return section;
    const params = new URL(req.url).searchParams;
    if (section === 'ports' && params.get('all') === '1') {
      await deleteAllPorts(g.assetId);
      return NextResponse.json(await payload(section, g.assetId), { headers: NO_STORE });
    }
    const id = positiveId(params.get('item'));
    if (id == null || section === 'extra') return NextResponse.json({ error: 'Registro inválido.' }, { status: 400 });
    const ok = section === 'supplies' ? await deleteSupply(g.assetId, id) : await deletePort(g.assetId, id);
    if (!ok) return NextResponse.json({ error: 'Registro no encontrado.' }, { status: 404 });
    return NextResponse.json(await payload(section, g.assetId), { headers: NO_STORE });
  } catch (err) {
    console.error('Error DELETE asset hardware:', err);
    return NextResponse.json({ error: 'No se pudo eliminar.' }, { status: 500 });
  }
}
