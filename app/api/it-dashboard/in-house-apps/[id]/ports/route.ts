import { NextResponse } from 'next/server';
import { loadInHouseAppById } from '../../../../../../lib/it-dashboard/inHouseAppsDb';
import { checkPortList } from '../../../../../../lib/it-dashboard/nocPorts';
import { NO_STORE, itDashboardUser, positiveId } from '../../../_guard';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/it-dashboard/in-house-apps/[id]/ports — tries the registered ports of each
 * server from the SynerLink server. Only registered addresses are tried.
 */
export async function GET(_req: Request, ctx: Ctx) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const id = positiveId((await ctx.params).id);
    const app = id == null ? null : await loadInHouseAppById(id);
    if (!app) return NextResponse.json({ error: 'Registro no encontrado.' }, { status: 404 });
    const servers = await Promise.all(
      app.servers.map(async (s) => ({ id: s.id, ports: await checkPortList(s.host, s.ports) }))
    );
    return NextResponse.json({ servers, checkedAt: new Date().toISOString() }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error GET /api/it-dashboard/in-house-apps/[id]/ports:', err);
    return NextResponse.json({ error: 'No se pudieron revisar los puertos.' }, { status: 500 });
  }
}
