import { NextResponse } from 'next/server';
import { loadThreatAnalysis } from '../../../../lib/it-dashboard/threatAnalysisDb';
import { findThreat, loadThreatFeed } from '../../../../lib/it-dashboard/threats';
import { NO_STORE, itDashboardUser } from '../_guard';

export const dynamic = 'force-dynamic';

/**
 * GET               → latest actively exploited vulnerabilities worldwide (CISA KEV, cached 30 min).
 * GET ?cve=CVE-…    → impact of one alert on each company, against the registered inventory.
 */
export async function GET(req: Request) {
  let analyzing = false;
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const cve = new URL(req.url).searchParams.get('cve');
    if (cve == null) return NextResponse.json({ feed: await loadThreatFeed() }, { headers: NO_STORE });

    if (!/^CVE-\d{4}-\d{4,10}$/.test(cve)) return NextResponse.json({ error: 'Alerta no válida.' }, { status: 400 });
    const threat = await findThreat(cve);
    if (!threat) return NextResponse.json({ error: 'La alerta ya no está en el catálogo. Actualice el panel.' }, { status: 404 });
    analyzing = true;
    return NextResponse.json({ analysis: await loadThreatAnalysis(threat) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error GET /api/it-dashboard/threats:', err);
    return analyzing
      ? NextResponse.json({ error: 'No se pudo analizar la alerta contra el inventario.' }, { status: 500 })
      : NextResponse.json({ error: 'No se pudo consultar la fuente de alertas.' }, { status: 502 });
  }
}
