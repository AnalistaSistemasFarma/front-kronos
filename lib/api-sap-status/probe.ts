/**
 * Estado de la API SAP (2026-11-27) — lado servidor. Por cada servidor:
 *   1. GET /health (sin token): ¿responde?, ¿cuánto tarda?, ¿lee de Service Layer o del espejo?
 *   2. GET /b1s/v1/PurchaseOrders?$top=1 SIN token: debe dar 401. No trae datos de SAP.
 * Solo lectura: nunca firma tokens ni consulta datos. Una foto compartida cada 15 s, así que más
 * personas mirando no significa más consultas a la API.
 */
import 'server-only';
import { hostOf, parseServers, sourceOf, verdictOf, type ApiSapServer, type ServerProbe, type Verdict } from './servers';

const TIMEOUT_MS = 5_000;
const CACHE_MS = 15_000;
/** Puntos de latencia por servidor (cada 15 s como mínimo → unos 30 min). */
const HISTORY_POINTS = 120;

export type ApiSapStatusSnapshot = {
  sampledAt: string;
  verdict: Verdict;
  servers: Array<ServerProbe & { history: Array<number | null> }>;
};

const history = new Map<string, Array<number | null>>();
let cached: { at: number; promise: Promise<ApiSapStatusSnapshot> } | null = null;

function errorText(error: unknown): string {
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return `No respondió en ${TIMEOUT_MS / 1000} s.`;
  }
  return 'No se pudo conectar.';
}

async function probe(server: ApiSapServer): Promise<ServerProbe> {
  const base: ServerProbe = {
    id: server.id,
    label: server.label,
    host: hostOf(server.url),
    inUse: server.inUse,
    ok: false,
    status: null,
    latencyMs: null,
    source: null,
    guardStatus: null,
    error: null,
    checkedAt: new Date().toISOString(),
  };

  try {
    const started = performance.now();
    const res = await fetch(`${server.url}/health`, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
    base.latencyMs = performance.now() - started;
    base.status = res.status;
    const body = await res.json().catch(() => null);
    base.ok = res.ok && Boolean(body && (body as { ok?: unknown }).ok === true);
    base.source = sourceOf(body);
    if (!base.ok) base.error = `/health respondió ${res.status}.`;
  } catch (error) {
    base.error = errorText(error);
    return base;
  }

  try {
    const res = await fetch(`${server.url}/b1s/v1/PurchaseOrders?$top=1`, {
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    base.guardStatus = res.status;
    await res.body?.cancel();
  } catch {
    base.guardStatus = null;
  }
  return base;
}

async function build(): Promise<ApiSapStatusSnapshot> {
  const servers = parseServers(process.env.SAP_API_SERVERS, process.env.SAP_API_URL);
  const probes = await Promise.all(servers.map(probe));
  return {
    sampledAt: new Date().toISOString(),
    verdict: verdictOf(probes),
    servers: probes.map((p) => {
      const points = history.get(p.host) ?? [];
      points.push(p.ok ? p.latencyMs : null);
      if (points.length > HISTORY_POINTS) points.splice(0, points.length - HISTORY_POINTS);
      history.set(p.host, points);
      return { ...p, history: [...points] };
    }),
  };
}

export function getApiSapStatus(): Promise<ApiSapStatusSnapshot> {
  const now = Date.now();
  if (!cached || now - cached.at >= CACHE_MS) {
    const promise = build();
    cached = { at: now, promise };
    // Si falla, la próxima persona vuelve a intentar en lugar de recibir el error guardado.
    promise.catch(() => {
      if (cached?.promise === promise) cached = null;
    });
  }
  return cached.promise;
}
