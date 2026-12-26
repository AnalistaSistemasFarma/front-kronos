import { NextResponse } from 'next/server';
import { validateAssetTicket } from '../../../../../../lib/it-dashboard/assetTickets';
import { createAssetTicket, listAssetTickets } from '../../../../../../lib/it-dashboard/assetTicketsDb';
import { loadAssetTypeName } from '../../../../../../lib/it-dashboard/serverDb';
import { NO_STORE, itDashboardUser, positiveId } from '../../../_guard';
import { brandText } from '../../../../../../lib/brand/config';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

async function guard(ctx: Ctx): Promise<{ email: string; assetId: number } | NextResponse> {
  const user = await itDashboardUser();
  if (user instanceof NextResponse) return user;
  const assetId = positiveId((await ctx.params).id);
  if (assetId == null) return NextResponse.json({ error: 'Activo inválido.' }, { status: 400 });
  if (!(await loadAssetTypeName(assetId))) return NextResponse.json({ error: 'Activo no encontrado.' }, { status: 404 });
  return { email: user, assetId };
}

/** GET — help-desk tickets linked to the asset. */
export async function GET(_req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    return NextResponse.json({ tickets: await listAssetTickets(g.assetId) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error GET asset tickets:', err);
    return NextResponse.json({ error: 'No se pudieron cargar los tickets.' }, { status: 500 });
  }
}

/** POST { caseType, priority, site, subject, description, categoryId, subcategoryId, activityId, departmentId, technicianId? } */
export async function POST(req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    const v = validateAssetTicket(await req.json().catch(() => null));
    if (!v.ok) return NextResponse.json({ error: 'Revise los datos del ticket.', fields: v.errors }, { status: 400 });
    const r = await createAssetTicket(g.assetId, v.value, g.email);
    if (r === 'no-asset') return NextResponse.json({ error: 'Activo no encontrado.' }, { status: 404 });
    if (r === 'no-user') return NextResponse.json({ error: brandText('Su usuario no está asociado a una empresa en SynerLink.') }, { status: 400 });
    return NextResponse.json({ id: r, tickets: await listAssetTickets(g.assetId) }, { status: 201, headers: NO_STORE });
  } catch (err) {
    console.error('Error POST asset ticket:', err);
    return NextResponse.json({ error: 'No se pudo crear el ticket.' }, { status: 500 });
  }
}
