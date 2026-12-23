import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Validation of the payload of scripts/agent-usage/agent_usage_collector.py. Numbers and short
 * identifiers only: any other field is dropped, so no conversation text can be stored.
 *
 * AGENT_USAGE_INGEST_KEYS = "horus:<key>,cosmo:<key>" (32+ characters each). A key only
 * publishes for its own machine. Closed by default: without the variable every request is refused.
 */

export const PLATFORMS = ['claude-code', 'openclaw', 'strands', 'other'] as const;
export type Platform = (typeof PLATFORMS)[number];
export const MODES = ['interactive', 'subagent', 'background', 'bridge'] as const;
export type UsageMode = (typeof MODES)[number];

export const MIN_KEY_LENGTH = 32;
export const MAX_ROWS = 2000;
const MAX_AGE_MS = 12 * 24 * 60 * 60_000;
const MAX_FUTURE_MS = 10 * 60_000;

export type SampleRow = {
  sampledAt: string;
  agent: string;
  platform: Platform;
  isShared: boolean;
  isOnline: boolean;
  memBytes: number;
  sharedMemBytes: number;
  cpuPct: number | null;
  sharedCpuPct: number;
  processes: number;
  accountHash: string | null;
};

export type UsageRow = {
  hourAt: string;
  agent: string;
  platform: Platform;
  mode: UsageMode;
  model: string;
  accountHash: string;
  input: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  output: number;
  requests: number;
  turns: number;
};

export type CollectorStats = { cpuMs: number; wallMs: number; maxRssBytes: number; bytesRead: number; backlogBytes: number; skipped: number };
export type AgentUsagePayload = { machine: string; version: string; collector: CollectorStats; samples: SampleRow[]; usage: UsageRow[]; dropped: number };

const NAME = /^[a-z0-9][a-z0-9_-]{0,59}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@[\]-]{0,79}$/;
const HASH = /^[0-9a-f]{12}$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const digest = (v: string) => createHash('sha256').update(v).digest();

export function parseIngestKeys(raw: string | undefined): Map<string, string> {
  const keys = new Map<string, string>();
  for (const part of (raw ?? '').split(',')) {
    const i = part.indexOf(':');
    const machine = part.slice(0, i).trim().toLowerCase();
    const key = part.slice(i + 1).trim();
    if (i > 0 && NAME.test(machine) && key.length >= MIN_KEY_LENGTH) keys.set(machine, key);
  }
  return keys;
}

/** Machine that owns the key, or null. Every key is compared in constant time. */
export function machineOfKey(token: string | null, keys: Map<string, string>): string | null {
  if (!token) return null;
  let machine: string | null = null;
  for (const [name, key] of keys) if (timingSafeEqual(digest(token), digest(key))) machine = name;
  return machine;
}

function count(v: unknown, max = Number.MAX_SAFE_INTEGER): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), max) : null;
}

function epoch(v: unknown, now: number, step: number): string | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const ms = Math.floor((v * 1000) / step) * step;
  return ms > now + MAX_FUTURE_MS || ms < now - MAX_AGE_MS ? null : new Date(ms).toISOString();
}

function parseSample(raw: unknown, now: number): SampleRow | null {
  if (!isObject(raw)) return null;
  const sampledAt = epoch(raw.at, now, 60_000);
  const platform = PLATFORMS.find((p) => p === raw.platform);
  const memBytes = count(raw.memBytes, 2 ** 45);
  if (!sampledAt || !platform || memBytes === null || typeof raw.agent !== 'string' || !NAME.test(raw.agent)) return null;
  const pct = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v * 100) / 100, 99_999) : null);
  return {
    sampledAt,
    agent: raw.agent,
    platform,
    isShared: raw.kind === 'shared',
    isOnline: raw.online === true,
    memBytes,
    sharedMemBytes: count(raw.sharedMemBytes, 2 ** 45) ?? 0,
    cpuPct: pct(raw.cpuPct),
    sharedCpuPct: pct(raw.sharedCpuPct) ?? 0,
    processes: count(raw.processes, 100_000) ?? 0,
    accountHash: typeof raw.account === 'string' && HASH.test(raw.account) ? raw.account : null,
  };
}

function parseUsage(raw: unknown, now: number): UsageRow | null {
  if (!isObject(raw)) return null;
  const hourAt = epoch(raw.hour, now, 3_600_000);
  const platform = PLATFORMS.find((p) => p === raw.platform);
  const mode = MODES.find((m) => m === raw.mode);
  if (!hourAt || !platform || !mode || typeof raw.agent !== 'string' || !NAME.test(raw.agent)) return null;
  // Rows without a model only count turns.
  if (typeof raw.model !== 'string' || (raw.model !== '' && !MODEL.test(raw.model))) return null;
  const values = [raw.input, raw.cacheRead, raw.cacheWrite5m, raw.cacheWrite1h, raw.output, raw.requests, raw.turns].map((v) => count(v, 1e13));
  if (values.some((v) => v === null)) return null;
  const [input, cacheRead, cacheWrite5m, cacheWrite1h, output, requests, turns] = values as number[];
  return {
    hourAt, agent: raw.agent, platform, mode, model: raw.model,
    accountHash: typeof raw.account === 'string' && HASH.test(raw.account) ? raw.account : '',
    input, cacheRead, cacheWrite5m, cacheWrite1h, output,
    requests: Math.min(requests, 2 ** 31 - 1), turns: Math.min(turns, 2 ** 31 - 1),
  };
}

/** Last row wins when a key is repeated, so the MERGE never sees duplicates. */
function unique<T>(rows: T[], key: (r: T) => string): T[] {
  return Array.from(new Map(rows.map((r) => [key(r), r])).values());
}

export function parsePayload(
  body: unknown,
  machine: string,
  now: number = Date.now()
): { ok: true; payload: AgentUsagePayload } | { ok: false; error: string } {
  if (!isObject(body)) return { ok: false, error: 'El cuerpo debe ser un objeto JSON' };
  if (body.machine !== machine) return { ok: false, error: 'La llave no corresponde a esta máquina' };
  const samplesRaw = Array.isArray(body.samples) ? body.samples : [];
  const usageRaw = Array.isArray(body.usage) ? body.usage : [];
  if (samplesRaw.length > MAX_ROWS || usageRaw.length > MAX_ROWS) return { ok: false, error: 'Demasiadas filas' };
  const samples = samplesRaw.map((r) => parseSample(r, now)).filter((r): r is SampleRow => r !== null);
  const usage = usageRaw.map((r) => parseUsage(r, now)).filter((r): r is UsageRow => r !== null);
  const stats = isObject(body.collector) ? body.collector : {};
  return {
    ok: true,
    payload: {
      machine,
      version: typeof body.version === 'string' && /^[0-9.]{1,20}$/.test(body.version) ? body.version : '?',
      collector: {
        cpuMs: count(stats.cpuMs, 2 ** 31 - 1) ?? 0,
        wallMs: count(stats.wallMs, 2 ** 31 - 1) ?? 0,
        maxRssBytes: count(stats.maxRssBytes) ?? 0,
        bytesRead: count(stats.bytesRead) ?? 0,
        backlogBytes: count(stats.backlogBytes) ?? 0,
        skipped: count(stats.skipped, 2 ** 31 - 1) ?? 0,
      },
      samples: unique(samples, (r) => [r.sampledAt, r.agent, r.platform].join('|')),
      usage: unique(usage, (r) => [r.hourAt, r.agent, r.platform, r.mode, r.model, r.accountHash].join('|')),
      dropped: samplesRaw.length - samples.length + usageRaw.length - usage.length,
    },
  };
}
