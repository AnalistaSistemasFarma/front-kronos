import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { withMssqlPool } from '../../../../lib/mssqlPool';
import { hasSystemMetricsAccess } from '../../../../lib/system-metrics/access';
import { buildCapacityReport, type CapacityInput, type CapacityReport } from '../../../../lib/system-metrics/capacity';
import { getCapacityJobStatus, isBlockerCaptureActive, type CapacityJobStatus } from '../../../../lib/system-metrics/capacityJob';
import { readCapacityInput, readRecentBlockers, type CapturedBlocker } from '../../../../lib/system-metrics/capacityStore';

/**
 * GET /api/system-metrics/capacity
 *
 * Capacity semaphore, captured head blockers (last 24 h) and the top-10 queries by logical
 * reads. Reads only the monitor's own tables (no DMV, no business table). Cached 60 s per process.
 */
const CACHE_MS = 60_000;

type CapacityResponse = {
  report: CapacityReport;
  topQueries: CapacityInput['topQueries'];
  blockers: CapturedBlocker[] | null;
  job: CapacityJobStatus;
  tablesMissing: boolean;
};

declare global {
  var __kronosCapacityCache: { at: number; data: CapacityResponse } | undefined;
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!(await hasSystemMetricsAccess(session.user.email))) {
      return NextResponse.json({ error: 'No tiene acceso a este módulo' }, { status: 403 });
    }

    const cached = globalThis.__kronosCapacityCache;
    if (cached && Date.now() - cached.at < CACHE_MS) {
      return NextResponse.json({ ...cached.data, cachedAt: new Date(cached.at).toISOString() });
    }

    const now = new Date();
    const data = await withMssqlPool(async (pool) => {
      const [input, blockers] = await Promise.all([
        readCapacityInput(pool, now, isBlockerCaptureActive()),
        readRecentBlockers(pool, 24, 30),
      ]);
      return {
        report: buildCapacityReport(input),
        topQueries: input.topQueries,
        blockers,
        job: getCapacityJobStatus(),
        tablesMissing: blockers === null,
      } satisfies CapacityResponse;
    });
    const at = Date.now();
    globalThis.__kronosCapacityCache = { at, data };
    return NextResponse.json({ ...data, cachedAt: new Date(at).toISOString() });
  } catch (error) {
    console.error('[system-metrics] Error leyendo la capacidad:', error);
    return NextResponse.json({ error: 'No se pudo leer la capacidad' }, { status: 500 });
  }
}
