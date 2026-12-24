import { NextResponse } from 'next/server';
import { extractBearer } from '../../../../../lib/integration/apiKeyAuth';
import { machineOfKey, parseIngestKeys, parsePayload } from '../../../../../lib/agent-usage/ingest';
import { withMssqlPool } from '../../../../../lib/mssqlPool';

/**
 * POST /api/system-metrics/agents/ingest  (Authorization: Bearer <key of the machine>)
 *
 * Receives the numbers of scripts/agent-usage/agent_usage_collector.py (one collector per Mac, every
 * 5 minutes). The key comes from AGENT_USAGE_INGEST_KEYS and only publishes for its own machine.
 */
const MAX_BYTES = 2 * 1024 * 1024;

export async function POST(request: Request) {
  const keys = parseIngestKeys(process.env.AGENT_USAGE_INGEST_KEYS);
  if (!keys.size) return NextResponse.json({ error: 'Ingesta no configurada' }, { status: 503 });
  const machine = machineOfKey(extractBearer(request.headers.get('authorization')), keys);
  if (!machine) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });

  let body: unknown;
  try {
    if (Number(request.headers.get('content-length') ?? 0) > MAX_BYTES) throw new RangeError();
    const text = await request.text();
    if (text.length > MAX_BYTES) throw new RangeError();
    body = JSON.parse(text);
  } catch (e) {
    return e instanceof RangeError
      ? NextResponse.json({ error: 'Cuerpo demasiado grande' }, { status: 413 })
      : NextResponse.json({ error: 'JSON inválido' }, { status: 400 });
  }
  const parsed = parsePayload(body, machine);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const p = parsed.payload;

  const [store, service] = await Promise.all([
    import('../../../../../lib/agent-usage/store'),
    import('../../../../../lib/agent-usage/service'),
  ]);
  try {
    await withMssqlPool((pool) => store.saveUsage(pool, p, new Date()));
  } catch (error) {
    if (store.isMissingTable(error)) return NextResponse.json({ error: 'Faltan las tablas agent_usage_*' }, { status: 503 });
    console.error('[agent-usage] Ingest failed:', error);
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 });
  }
  // The data is already stored: a failure here must not make the collector send it again.
  try {
    await withMssqlPool(async (pool) => {
      await service.rollupIfDue(pool, p);
      await service.raiseAgentAlerts(pool);
    });
  } catch (error) {
    console.warn('[agent-usage] Rollup or alerts failed:', error instanceof Error ? error.message : error);
  }
  return NextResponse.json({ ok: true, samples: p.samples.length, usage: p.usage.length, dropped: p.dropped });
}
