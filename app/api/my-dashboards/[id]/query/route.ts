import { NextRequest, NextResponse } from 'next/server';
import type { DashboardEvent } from '../../../../../lib/my-dashboards/interactive';
import { queryPage } from '../../../../../lib/my-dashboards/service';
import { dbDeps, errorResponse, NO_STORE, parseId, sessionViewer } from '../../../../../lib/my-dashboards/server';
import { STREAM_CONTENT_TYPE } from '../../../../../lib/my-dashboards/stream';

/**
 * Interactive view of a page.
 *   POST { filters, crossFilters, dateRange, drill, pivots, fresh }
 *     Accept: application/x-ndjson -> one JSON event per line, as each block is ready
 *                                     (DashboardEvent; { type: 'error' } when it stops halfway)
 *     otherwise                    -> { layout, blocks, slicers, refreshedAt, sources } when all is ready
 * The state only carries dimension keys and values; the server validates them against the
 * source models and resolves the data with the VIEWER's identity.
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Ctx = { params: Promise<{ id: string }> };

/** Keeps proxies from closing a quiet connection while a slow company answers. */
const PING_MS = 15_000;

export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const viewer = await sessionViewer();
    if (!viewer) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Tablero inválido' }, { status: 400, headers: NO_STORE });
    const body = await request.json().catch(() => null);
    if (!(request.headers.get('accept') ?? '').includes(STREAM_CONTENT_TYPE)) {
      const { layout, blocks, slicers, refreshedAt, sources } = await queryPage(dbDeps, viewer, id, body, 'view');
      return NextResponse.json({ layout, blocks, slicers, refreshedAt, sources }, { headers: NO_STORE });
    }
    return await streamPage((progress) => queryPage(dbDeps, viewer, id, body, 'view', progress), request.signal);
  } catch (error) {
    return errorResponse(error, 'POST query');
  }
}

/** Waits for the first event, so a refusal (403, 429…) is still a normal HTTP error. */
async function streamPage(
  run: (progress: { onEvent: (event: DashboardEvent) => void; signal: AbortSignal }) => Promise<unknown>,
  requestSignal: AbortSignal
): Promise<Response> {
  const leave = new AbortController();
  requestSignal.addEventListener('abort', () => leave.abort(), { once: true });
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
    cancel() {
      leave.abort();
    },
  });
  const send = (event: unknown) => {
    if (leave.signal.aborted) return;
    try {
      controller?.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
    } catch {
      leave.abort();
    }
  };
  let first!: () => void;
  const started = new Promise<void>((r) => (first = r));
  const ping = setInterval(() => send({ type: 'ping' }), PING_MS);
  let opened = false;
  const work = run({
    signal: leave.signal,
    onEvent(event) {
      send(event);
      opened = true;
      first();
    },
  })
    .catch((error: unknown) => {
      if (!opened) throw error;
      if (leave.signal.aborted) return;
      console.error('[my-dashboards] stream:', error instanceof Error ? error.message : error);
      send({ type: 'error', message: 'La consulta se interrumpió. Pulse Actualizar para continuar.' });
    })
    .finally(() => {
      clearInterval(ping);
      try {
        controller?.close();
      } catch {
        // already closed by the browser
      }
    });
  await Promise.race([started, work]);
  void work.catch(() => undefined);
  return new Response(stream, {
    headers: { ...NO_STORE, 'Cache-Control': 'no-store, no-transform', 'Content-Type': `${STREAM_CONTENT_TYPE}; charset=utf-8`, 'X-Accel-Buffering': 'no' },
  });
}
