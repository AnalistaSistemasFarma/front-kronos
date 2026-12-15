import { NextResponse } from 'next/server';
import { validateSoftwareUpdate } from '../../../../../../lib/it-dashboard/knowledge';
import { createSoftwareUpdate, deleteSoftwareUpdate, listSoftwareUpdates } from '../../../../../../lib/it-dashboard/knowledgeDb';
import { loadSoftwareById } from '../../../../../../lib/it-dashboard/softwareDb';
import { NO_STORE, itDashboardUser, positiveId } from '../../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

async function guard(ctx: Ctx): Promise<{ email: string; id: number } | NextResponse> {
  const user = await itDashboardUser();
  if (user instanceof NextResponse) return user;
  const id = positiveId((await ctx.params).id);
  if (id == null) return NextResponse.json({ error: 'Registro inválido.' }, { status: 400 });
  if (!(await loadSoftwareById(id))) return NextResponse.json({ error: 'Registro no encontrado.' }, { status: 404 });
  return { email: user, id };
}

/** GET /api/it-dashboard/software/[id]/updates — update history. */
export async function GET(_req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    return NextResponse.json({ updates: await listSoftwareUpdates(g.id) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error GET software updates:', err);
    return NextResponse.json({ error: 'No se pudo cargar el historial de actualizaciones.' }, { status: 500 });
  }
}

/** POST { updateDate, version, description } */
export async function POST(req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    const v = validateSoftwareUpdate(await req.json().catch(() => null));
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
    await createSoftwareUpdate(g.id, v.value, g.email);
    return NextResponse.json({ updates: await listSoftwareUpdates(g.id) }, { status: 201, headers: NO_STORE });
  } catch (err) {
    console.error('Error POST software updates:', err);
    return NextResponse.json({ error: 'No se pudo registrar la actualización.' }, { status: 500 });
  }
}

/** DELETE ?item=N */
export async function DELETE(req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    const item = positiveId(new URL(req.url).searchParams.get('item'));
    if (item == null) return NextResponse.json({ error: 'Registro inválido.' }, { status: 400 });
    if (!(await deleteSoftwareUpdate(g.id, item))) return NextResponse.json({ error: 'Registro no encontrado.' }, { status: 404 });
    return NextResponse.json({ updates: await listSoftwareUpdates(g.id) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error DELETE software updates:', err);
    return NextResponse.json({ error: 'No se pudo eliminar la actualización.' }, { status: 500 });
  }
}
