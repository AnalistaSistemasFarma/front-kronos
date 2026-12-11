import { timingSafeEqual } from 'node:crypto';

/**
 * Dashboard TI - server agent (2026-12-11). Every server runs a small
 * PowerShell task (scripts/it-dashboard/server-agent.ps1) that READS its own
 * CPU, memory, disks and uptime and POSTs them here every 5 minutes. Nobody
 * connects to the servers; the agent only sends. Key: IT_SERVER_AGENT_KEYS
 * (comma separated, 24+ characters each).
 */

export interface ServerDisk {
  name: string;
  sizeGb: number;
  freeGb: number;
}

export interface ServerAgentSample {
  host: string;
  cpuPct: number;
  memUsedPct: number;
  memTotalMb: number;
  uptimeHours: number | null;
  osName: string;
  disks: ServerDisk[];
}

export function agentKeys(env: Record<string, string | undefined> = process.env as Record<string, string | undefined>): string[] {
  return (env.IT_SERVER_AGENT_KEYS ?? '')
    .split(',')
    .map((k) => k.trim())
    .filter((k) => k.length >= 24);
}

export function isValidAgentKey(token: string | null | undefined, keys: string[] = agentKeys()): boolean {
  if (!token) return false;
  let ok = false;
  for (const key of keys) {
    const a = Buffer.from(token);
    const b = Buffer.from(key);
    if (a.length === b.length && timingSafeEqual(a, b)) ok = true;
  }
  return ok;
}

const HOST = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

const pct = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) / 100 : null;
};

export function validateAgentSample(body: unknown): { ok: true; value: ServerAgentSample } | { ok: false; error: string } {
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const host = String(src.host ?? '').trim();
  if (!HOST.test(host)) return { ok: false, error: 'host no válido' };
  const cpuPct = pct(src.cpuPct);
  const memUsedPct = pct(src.memUsedPct);
  if (cpuPct == null || memUsedPct == null) return { ok: false, error: 'cpuPct y memUsedPct deben estar entre 0 y 100' };
  const memTotalMb = Math.round(Number(src.memTotalMb));
  if (!Number.isFinite(memTotalMb) || memTotalMb <= 0 || memTotalMb > 64 * 1024 * 1024) return { ok: false, error: 'memTotalMb no válido' };
  const up = Number(src.uptimeHours);
  const disksRaw = Array.isArray(src.disks) ? src.disks.slice(0, 26) : [];
  const disks: ServerDisk[] = [];
  for (const d of disksRaw) {
    const o = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>;
    const name = String(o.name ?? '').trim().slice(0, 20);
    const sizeGb = Number(o.sizeGb);
    const freeGb = Number(o.freeGb);
    if (!name || !Number.isFinite(sizeGb) || !Number.isFinite(freeGb) || sizeGb <= 0 || freeGb < 0) continue;
    disks.push({ name, sizeGb: Math.round(sizeGb * 10) / 10, freeGb: Math.round(Math.min(freeGb, sizeGb) * 10) / 10 });
  }
  return {
    ok: true,
    value: {
      host: host.split('.')[0].toUpperCase(),
      cpuPct,
      memUsedPct,
      memTotalMb,
      uptimeHours: Number.isFinite(up) && up >= 0 ? Math.round(up * 10) / 10 : null,
      osName: String(src.osName ?? '').trim().slice(0, 120),
      disks,
    },
  };
}

/** Disks stored as «C:|100|40;D:|500|120» (name|size GB|free GB). */
export function encodeDisks(disks: ServerDisk[]): string {
  return disks.map((d) => `${d.name.replace(/[|;]/g, '')}|${d.sizeGb}|${d.freeGb}`).join(';');
}

export function decodeDisks(raw: string | null | undefined): ServerDisk[] {
  return (raw ?? '')
    .split(';')
    .map((p) => p.split('|'))
    .filter((p) => p.length === 3)
    .map(([name, size, free]) => ({ name, sizeGb: Number(size), freeGb: Number(free) }))
    .filter((d) => d.name && Number.isFinite(d.sizeGb) && Number.isFinite(d.freeGb));
}
