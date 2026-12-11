import { NextResponse } from 'next/server';
import { loadThreatFeed } from '../../../../lib/it-dashboard/threats';
import { NO_STORE, itDashboardUser } from '../_guard';

export const dynamic = 'force-dynamic';

/** GET → latest actively exploited vulnerabilities worldwide (CISA KEV, cached 30 min). */
export async function GET() {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    return NextResponse.json({ feed: await loadThreatFeed() }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error GET /api/it-dashboard/threats:', err);
    return NextResponse.json({ error: 'No se pudo consultar la fuente de alertas.' }, { status: 502 });
  }
}
