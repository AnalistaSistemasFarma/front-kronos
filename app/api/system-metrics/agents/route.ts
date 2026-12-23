import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { checkAdminPrivileges } from '../../../../lib/access-control';
import { RANGE_DAYS, type AgentUsageReport, type RangeKey } from '../../../../lib/agent-usage/report';
import { isMissingTable } from '../../../../lib/agent-usage/store';
import { readReport } from '../../../../lib/agent-usage/service';
import { withMssqlPool } from '../../../../lib/mssqlPool';
import { hasSystemMetricsAccess } from '../../../../lib/system-metrics/access';

/**
 * GET /api/system-metrics/agents?range=24h|7d|30d|90d
 *
 * Consumption of every AI agent. Needs the module AND administrator privileges. Cached 2 minutes
 * per process and range.
 */
const CACHE_MS = 2 * 60_000;
const cache = new Map<RangeKey, { at: number; data: AgentUsageReport }>();

export async function GET(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!(await hasSystemMetricsAccess(email)) || !(await checkAdminPrivileges(email))) {
      return NextResponse.json({ error: 'Esta pestaña es solo para administradores' }, { status: 403 });
    }
    const raw = new URL(request.url).searchParams.get('range') ?? '24h';
    const range = (raw in RANGE_DAYS ? raw : '24h') as RangeKey;
    let hit = cache.get(range);
    if (!hit || Date.now() - hit.at > CACHE_MS) {
      hit = { at: Date.now(), data: await withMssqlPool((pool) => readReport(pool, range)) };
      cache.set(range, hit);
    }
    return NextResponse.json({ ...hit.data, range, generatedAt: new Date(hit.at).toISOString() });
  } catch (error) {
    if (isMissingTable(error)) return NextResponse.json({ tablesMissing: true });
    console.error('[agent-usage] Error leyendo el consumo:', error);
    return NextResponse.json({ error: 'No se pudo leer el consumo de los agentes' }, { status: 500 });
  }
}
