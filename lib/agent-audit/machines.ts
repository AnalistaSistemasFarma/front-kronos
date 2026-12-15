/**
 * AGENT AUDIT -> INVENTORY -> MACHINES (Nicolas Rivera, 2026-11-30, SynerLink
 * conv 1 msg 42908): which Mac runs each agent, how loaded each Mac is and how
 * many more agents fit.
 *
 * The data comes from scripts/agent-inventory/machine_metrics.py (horus Mac,
 * every 10 minutes, read-only over SSH). This module is pure: it validates the
 * collector payload and computes the capacity, so it can be unit tested.
 *
 * Capacity rule (agreed with the request): keep at least 25 % of RAM free and
 * the 5-minute load below the number of cores. An agent "costs" the p95 of the
 * resident memory measured for its runtime across the fleet (Claude Code: bot
 * + MCP servers + engram + its two puente-hilos; openclaw: its share of the
 * shared gateway + its bridges). For openclaw the cost of the same machine is
 * used when that machine already runs openclaw agents, because the gateway
 * cost per agent changes a lot between machines.
 */

export const RUNTIMES = ["claude-code", "openclaw"] as const;
export type Runtime = (typeof RUNTIMES)[number];

export interface MachineAgent {
  code: string;
  runtime: Runtime;
  online: boolean;
  rssBytes: number;
  tokenGroup: string | null;
}

export interface MachineSnapshot {
  code: string;
  label: string;
  reachable: boolean;
  error: string | null;
  model: string | null;
  chip: string | null;
  cpuCores: number | null;
  perfCores: number | null;
  effCores: number | null;
  memTotalBytes: number | null;
  memUsedBytes: number | null;
  swapTotalBytes: number | null;
  swapUsedBytes: number | null;
  load1: number | null;
  load5: number | null;
  load15: number | null;
  diskTotalBytes: number | null;
  diskFreeBytes: number | null;
  osVersion: string | null;
  bootAt: string | null;
  bridges: number;
  agents: MachineAgent[];
}

export interface MachinesPayload {
  collectorHost: string | null;
  collectorVersion: string | null;
  sampledAt: string;
  machines: MachineSnapshot[];
}

export class MachinesValidationError extends Error {}

export const MAX_MACHINES = 40;
export const MAX_AGENTS_PER_MACHINE = 120;
/** Fraction of RAM that must stay free. */
export const MIN_FREE_RATIO = 0.25;
/** macOS 26.3 stops opening TCP connections after this uptime (TIME_WAIT never expires). */
export const TCP_UPTIME_LIMIT_DAYS = 49.7;
export const LOW_DISK_BYTES = 40 * 1024 ** 3;

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()+-]{0,79}$/;
const FINGERPRINT = /^[0-9a-f]{12}$/;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function safeText(v: unknown, max = 80): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim().slice(0, max);
  return t && SAFE_NAME.test(t) ? t : null;
}

function freeText(v: unknown, max = 200): string | null {
  if (typeof v !== "string") return null;
  // Short diagnostic text: printable characters only.
  const t = v
    .replace(/[^\p{L}\p{N} .,:;()/_+-]/gu, "")
    .trim()
    .slice(0, max);
  return t || null;
}

function nonNegative(v: unknown, max = Number.MAX_SAFE_INTEGER): number | null {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return null;
  return Math.min(v, max);
}

function isoDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function parseAgent(raw: unknown): MachineAgent | null {
  if (!isObject(raw)) return null;
  const code = safeText(raw.code, 60);
  const runtime = RUNTIMES.find((r) => r === raw.runtime);
  if (!code || !runtime) return null;
  const token =
    typeof raw.tokenGroup === "string" && FINGERPRINT.test(raw.tokenGroup)
      ? raw.tokenGroup
      : null;
  return {
    code: code.toLowerCase(),
    runtime,
    online: raw.online === true,
    rssBytes: Math.round(nonNegative(raw.rssBytes, 256 * 1024 ** 3) ?? 0),
    tokenGroup: token,
  };
}

function parseMachine(raw: unknown): MachineSnapshot {
  if (!isObject(raw))
    throw new MachinesValidationError("Each machine must be an object.");
  const code = safeText(raw.code, 40);
  if (!code) throw new MachinesValidationError("Machine without a valid code.");
  const agentsRaw = Array.isArray(raw.agents) ? raw.agents : [];
  if (agentsRaw.length > MAX_AGENTS_PER_MACHINE) {
    throw new MachinesValidationError(`Too many agents on machine ${code}.`);
  }
  const seen = new Set<string>();
  const agents: MachineAgent[] = [];
  for (const a of agentsRaw) {
    const p = parseAgent(a);
    if (p && !seen.has(`${p.runtime}:${p.code}`)) {
      seen.add(`${p.runtime}:${p.code}`);
      agents.push(p);
    }
  }
  const memTotal = nonNegative(raw.memTotalBytes);
  const memUsed = nonNegative(raw.memUsedBytes);
  return {
    code: code.toLowerCase(),
    label: safeText(raw.label) ?? code,
    reachable: raw.reachable !== false,
    error: freeText(raw.error),
    model: safeText(raw.model, 40),
    chip: safeText(raw.chip, 60),
    cpuCores: nonNegative(raw.cpuCores, 1024),
    perfCores: nonNegative(raw.perfCores, 1024),
    effCores: nonNegative(raw.effCores, 1024),
    memTotalBytes: memTotal,
    memUsedBytes:
      memUsed !== null && memTotal !== null
        ? Math.min(memUsed, memTotal)
        : memUsed,
    swapTotalBytes: nonNegative(raw.swapTotalBytes),
    swapUsedBytes: nonNegative(raw.swapUsedBytes),
    load1: nonNegative(raw.load1, 10_000),
    load5: nonNegative(raw.load5, 10_000),
    load15: nonNegative(raw.load15, 10_000),
    diskTotalBytes: nonNegative(raw.diskTotalBytes),
    diskFreeBytes: nonNegative(raw.diskFreeBytes),
    osVersion: safeText(raw.osVersion, 20),
    bootAt: isoDate(raw.bootAt),
    bridges: Math.round(nonNegative(raw.bridges, 10_000) ?? 0),
    agents,
  };
}

/** Validates the collector body. Unknown fields are dropped; nothing free-form is stored. */
export function parseMachinesPayload(body: unknown): MachinesPayload {
  if (!isObject(body))
    throw new MachinesValidationError("The body must be a JSON object.");
  if (!Array.isArray(body.machines) || body.machines.length === 0) {
    throw new MachinesValidationError(
      "The body must include at least one machine.",
    );
  }
  if (body.machines.length > MAX_MACHINES)
    throw new MachinesValidationError("Too many machines.");
  const machines = body.machines.map(parseMachine);
  const codes = new Set<string>();
  for (const m of machines) {
    if (codes.has(m.code))
      throw new MachinesValidationError(`Duplicated machine: ${m.code}.`);
    codes.add(m.code);
  }
  const collector = isObject(body.collector) ? body.collector : {};
  return {
    collectorHost: safeText(collector.host, 80),
    collectorVersion: safeText(collector.version, 20),
    sampledAt: isoDate(body.sampledAt) ?? new Date().toISOString(),
    machines,
  };
}

// ---------------------------------------------------------------------------
// Capacity
// ---------------------------------------------------------------------------

export interface RuntimeCost {
  runtime: Runtime;
  samples: number;
  avgBytes: number;
  p95Bytes: number;
}

export type MachineStatus = "ok" | "tight" | "full" | "unreachable";

export interface MachineCapacity {
  code: string;
  freeBytes: number | null;
  freeRatio: number | null;
  /** RAM that can still be used while keeping MIN_FREE_RATIO free (negative = over the limit). */
  headroomBytes: number | null;
  cpuOk: boolean;
  fitClaudeCode: number;
  fitOpenclaw: number;
  openclawCostBytes: number;
  status: MachineStatus;
  warnings: string[];
  tcpLimitAt: string | null;
}

export interface FleetCapacity {
  costs: Record<Runtime, RuntimeCost>;
  machines: MachineCapacity[];
  totals: {
    machines: number;
    agents: number;
    online: number;
    claudeCode: number;
    openclaw: number;
    bridges: number;
    fitClaudeCode: number;
    fitOpenclaw: number;
  };
  sharedTokens: { tokenGroup: string; agents: string[] }[];
}

/** Fallback cost when there are no measurements yet (about the measured fleet p95 on 2026-11-30). */
export const DEFAULT_COST_BYTES: Record<Runtime, number> = {
  "claude-code": 1200 * 1024 ** 2,
  openclaw: 1100 * 1024 ** 2,
};

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    s.length - 1,
    Math.max(0, Math.round(p * (s.length - 1))),
  );
  return s[idx];
}

function cost(runtime: Runtime, values: number[]): RuntimeCost {
  if (values.length === 0) {
    return {
      runtime,
      samples: 0,
      avgBytes: DEFAULT_COST_BYTES[runtime],
      p95Bytes: DEFAULT_COST_BYTES[runtime],
    };
  }
  const avg = values.reduce((a, b) => a + b, 0) / values.length;
  return {
    runtime,
    samples: values.length,
    avgBytes: Math.round(avg),
    p95Bytes: percentile(values, 0.95),
  };
}

/** Date when a macOS 26.3 machine reaches the TCP uptime limit, or null when it does not apply. */
export function tcpLimitDate(
  osVersion: string | null,
  bootAt: string | null,
): Date | null {
  if (!osVersion || !bootAt || !/^26\.3(\.|$)/.test(osVersion)) return null;
  const boot = new Date(bootAt).getTime();
  if (Number.isNaN(boot)) return null;
  return new Date(boot + TCP_UPTIME_LIMIT_DAYS * 86_400_000);
}

export function computeCapacity(
  machines: MachineSnapshot[],
  now: Date = new Date(),
): FleetCapacity {
  const online = machines.flatMap((m) =>
    m.agents.filter((a) => a.online && a.rssBytes > 0),
  );
  const costs: Record<Runtime, RuntimeCost> = {
    "claude-code": cost(
      "claude-code",
      online.filter((a) => a.runtime === "claude-code").map((a) => a.rssBytes),
    ),
    openclaw: cost(
      "openclaw",
      online.filter((a) => a.runtime === "openclaw").map((a) => a.rssBytes),
    ),
  };

  const result: MachineCapacity[] = machines.map((m) => {
    const warnings: string[] = [];
    const tcp = tcpLimitDate(m.osVersion, m.bootAt);
    const hostOc = m.agents.filter(
      (a) => a.runtime === "openclaw" && a.online && a.rssBytes > 0,
    );
    const openclawCost =
      hostOc.length > 0
        ? Math.max(
            1,
            Math.round(
              hostOc.reduce((s, a) => s + a.rssBytes, 0) / hostOc.length,
            ),
          )
        : costs.openclaw.p95Bytes;
    if (!m.reachable || m.memTotalBytes === null || m.memUsedBytes === null) {
      return {
        code: m.code,
        freeBytes: null,
        freeRatio: null,
        headroomBytes: null,
        cpuOk: false,
        fitClaudeCode: 0,
        fitOpenclaw: 0,
        openclawCostBytes: openclawCost,
        status: "unreachable",
        warnings: m.error ? [m.error] : [],
        tcpLimitAt: tcp?.toISOString() ?? null,
      };
    }
    const free = m.memTotalBytes - m.memUsedBytes;
    const headroom = m.memTotalBytes * (1 - MIN_FREE_RATIO) - m.memUsedBytes;
    const cpuOk =
      m.load5 === null || m.cpuCores === null || m.load5 < m.cpuCores;
    const fit = (c: number) =>
      cpuOk && headroom > 0 && c > 0 ? Math.floor(headroom / c) : 0;
    const fitClaudeCode = fit(costs["claude-code"].p95Bytes);
    const fitOpenclaw = fit(openclawCost);

    if (headroom <= 0) warnings.push("RAM sobre el límite del 75 %");
    if (!cpuOk) warnings.push("Carga de CPU por encima de los núcleos");
    if ((m.swapUsedBytes ?? 0) > 1024 ** 3)
      warnings.push("Usa memoria de intercambio (swap)");
    if (m.diskFreeBytes !== null && m.diskFreeBytes < LOW_DISK_BYTES)
      warnings.push("Menos de 40 GB libres en disco");
    if (tcp) {
      const days = Math.ceil((tcp.getTime() - now.getTime()) / 86_400_000);
      warnings.push(
        days <= 0
          ? "macOS 26.3: pasó los 49,7 días, reiniciar ya"
          : `macOS 26.3: reiniciar antes de ${days} días`,
      );
    }
    const offline = m.agents.filter((a) => !a.online).length;
    if (offline > 0) warnings.push(`${offline} agente(s) fuera de línea`);

    const status: MachineStatus =
      headroom <= 0 || !cpuOk ? "full" : fitClaudeCode <= 1 ? "tight" : "ok";
    return {
      code: m.code,
      freeBytes: free,
      freeRatio: free / m.memTotalBytes,
      headroomBytes: headroom,
      cpuOk,
      fitClaudeCode,
      fitOpenclaw,
      openclawCostBytes: openclawCost,
      status,
      warnings,
      tcpLimitAt: tcp?.toISOString() ?? null,
    };
  });

  const tokens = new Map<string, string[]>();
  for (const m of machines) {
    for (const a of m.agents) {
      if (!a.tokenGroup) continue;
      tokens.set(a.tokenGroup, [...(tokens.get(a.tokenGroup) ?? []), a.code]);
    }
  }
  const all = machines.flatMap((m) => m.agents);
  return {
    costs,
    machines: result,
    totals: {
      machines: machines.length,
      agents: all.length,
      online: all.filter((a) => a.online).length,
      claudeCode: all.filter((a) => a.runtime === "claude-code").length,
      openclaw: all.filter((a) => a.runtime === "openclaw").length,
      bridges: machines.reduce((s, m) => s + m.bridges, 0),
      fitClaudeCode: result.reduce((s, c) => s + c.fitClaudeCode, 0),
      fitOpenclaw: result.reduce((s, c) => s + c.fitOpenclaw, 0),
    },
    sharedTokens: [...tokens.entries()]
      .filter(([, agents]) => agents.length > 1)
      .map(([tokenGroup, agents]) => ({ tokenGroup, agents: agents.sort() }))
      .sort(
        (a, b) =>
          b.agents.length - a.agents.length ||
          a.tokenGroup.localeCompare(b.tokenGroup),
      ),
  };
}

// ---------------------------------------------------------------------------
// View (latest snapshot of each machine + capacity)
// ---------------------------------------------------------------------------

/** A machine whose last sample is older than this is shown as stale. */
export const STALE_AFTER_MINUTES = 30;

export interface MachineView extends MachineSnapshot {
  sampledAt: string;
  stale: boolean;
}

export interface MachinesView {
  sampledAt: string | null;
  machines: MachineView[];
  capacity: FleetCapacity;
}

/** Builds the view from the stored rows (latest per machine). Rows that fail validation are skipped. */
export function buildMachinesView(
  rows: { sampledAt: Date; payload: string }[],
  now: Date,
): MachinesView {
  const machines: MachineView[] = [];
  let latest: number | null = null;
  for (const row of rows) {
    let parsed: MachineSnapshot;
    try {
      parsed = parseMachinesPayload({ machines: [JSON.parse(row.payload)] })
        .machines[0];
    } catch {
      continue;
    }
    const t = row.sampledAt.getTime();
    latest = latest === null ? t : Math.max(latest, t);
    machines.push({
      ...parsed,
      sampledAt: row.sampledAt.toISOString(),
      stale: now.getTime() - t > STALE_AFTER_MINUTES * 60_000,
    });
  }
  machines.sort(
    (a, b) => b.agents.length - a.agents.length || a.code.localeCompare(b.code),
  );
  return {
    sampledAt: latest === null ? null : new Date(latest).toISOString(),
    machines,
    capacity: computeCapacity(machines, now),
  };
}
