import { NextResponse } from 'next/server';
import { validateServiceProvider } from '../../../../../lib/it-dashboard/serviceProvider';
import {
  deleteServiceProvider,
  loadServiceProviderById,
  updateServiceProvider,
} from '../../../../../lib/it-dashboard/serviceProviderDb';
import { NO_STORE, itDashboardUser, positiveId } from '../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** PUT /api/it-dashboard/service-providers/[id] — edits a service provider. */
export async function PUT(req: Request, ctx: Ctx) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const id = positiveId((await ctx.params).id);
    if (id == null) return NextResponse.json({ error: 'Registro inválido.' }, { status: 400 });
    if (!(await loadServiceProviderById(id))) return NextResponse.json({ error: 'Registro no encontrado.' }, { status: 404 });
    const v = validateServiceProvider(await req.json().catch(() => null));
    if (!v.ok) return NextResponse.json({ error: 'Revise los datos del proveedor.', fields: v.errors }, { status: 400 });
    const item = await updateServiceProvider(id, v.value, user);
    return NextResponse.json({ item }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error PUT /api/it-dashboard/service-providers/[id]:', err);
    return NextResponse.json({ error: 'No se pudo guardar el proveedor.' }, { status: 500 });
  }
}

/** DELETE /api/it-dashboard/service-providers/[id] */
export async function DELETE(_req: Request, ctx: Ctx) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const id = positiveId((await ctx.params).id);
    if (id == null) return NextResponse.json({ error: 'Registro inválido.' }, { status: 400 });
    if (!(await deleteServiceProvider(id))) return NextResponse.json({ error: 'Registro no encontrado.' }, { status: 404 });
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error DELETE /api/it-dashboard/service-providers/[id]:', err);
    return NextResponse.json({ error: 'No se pudo eliminar el proveedor.' }, { status: 500 });
  }
}
