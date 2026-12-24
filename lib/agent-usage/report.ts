import type { EarlyWarning } from '../system-metrics/earlyWarnings';
import type { Platform, UsageMode } from './ingest';
import { estimatedUsd, POINT_USD, type TokenCounts } from './prices';

/** Pure model of the tab «Agentes»: joins machine samples, tokens, account quotas and real use. */

export type TokenRow = TokenCounts & {
  bucket: string;
  machine: string;
  agent: string;
  platform: Platform;
  mode: UsageMode;
  model: string;
  accountHash: string | null;
  requests: number;
  turns: number;
};
export type MachineRow = {
  machine: string;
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
export type MemoryPoint = { bucket: string; agent: string; platform: Platform; memBytes: number; ownMemBytes: number; cpuPct: number | null };
export type RealUseRow = { agent: string; messages: number; people: number; conversations: number };
export type AgentInfo = { code: string; name: string };
export type AccountQuotaRow = {
  agent: string;
  weekPct: number | null;
  weekResetAt: string | null;
  fiveHourPct: number | null;
  fiveHourResetAt: string | null;
  measuredAt: string | null;
};
export type CollectorRow = {
  machine: string;
  version: string;
  lastSeenAt: string;
  cpuMs: number;
  wallMs: number;
  maxRssBytes: number;
  bytesRead: number;
  backlogBytes: number;
  skipped: number;
};

export type ModePoints = Record<UsageMode, number>;
export type AgentUsage = {
  key: string;
  code: string;
  name: string;
  platform: Platform;
  machine: string;
  isShared: boolean;
  isOnline: boolean;
  /** Memory of its own processes. */
  memBytes: number;
  /** Equal share of the shared processes (openclaw gateway, strands decider). */
  sharedMemBytes: number;
  cpuPct: number | null;
  processes: number;
  points: number;
  usd: number;
  tokens: TokenCounts;
  requests: number;
  turns: number;
  modes: ModePoints;
  models: Array<{ model: string; points: number; requests: number }>;
  account: string | null;
  previousPoints: number | null;
  messages: number;
  people: number;
  conversations: number;
  pointsPerConversation: number | null;
  series: number[];
  memorySeries: Array<number | null>;
  /** High consumption with little or no use by people. */
  isLowUse: boolean;
};
export type AccountUsage = {
  alias: string;
  label: string;
  weekPct: number | null;
  weekResetAt: string | null;
  projectedPct: number | null;
  fiveHourPct: number | null;
  fiveHourResetAt: string | null;
  measuredAt: string | null;
  agents: string[];
  points: number;
};
export type PlatformUsage = {
  platform: Platform;
  agents: number;
  avgMemBytes: number;
  avgCpuPct: number;
  points: number;
  conversations: number;
  pointsPerConversation: number | null;
};
export type AgentUsageReport = {
  buckets: string[];
  agents: AgentUsage[];
  accounts: AccountUsage[];
  platforms: PlatformUsage[];
  totals: { memBytes: number; points: number; usd: number; previousPoints: number | null; messages: number; conversations: number; online: number; agents: number };
  medianPointsPerConversation: number | null;
  collectors: CollectorRow[];
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const COLOMBIA_OFFSET_MS = 5 * HOUR;

export type RangeKey = '24h' | '7d' | '30d' | '90d';
export const RANGE_DAYS: Record<RangeKey, number> = { '24h': 1, '7d': 7, '30d': 30, '90d': 90 };

/** Colombia day (yyyy-mm-dd) of a moment. */
export const colombiaDay = (ms: number) => new Date(ms - COLOMBIA_OFFSET_MS).toISOString().slice(0, 10);

/** Buckets of the range (UTC hours or Colombia days), the start of the range and of the previous period. */
export function rangeWindow(range: RangeKey, now: Date): { hourly: boolean; from: Date; previousFrom: Date; buckets: string[] } {
  if (range === '24h') {
    const last = Math.floor(now.getTime() / HOUR) * HOUR;
    const buckets = Array.from({ length: 24 }, (_, i) => new Date(last - (23 - i) * HOUR).toISOString().replace('.000Z', 'Z'));
    return { hourly: true, from: new Date(last - 23 * HOUR), previousFrom: new Date(last - 47 * HOUR), buckets };
  }
  const days = RANGE_DAYS[range];
  const today = Date.parse(`${colombiaDay(now.getTime())}T00:00:00Z`) + COLOMBIA_OFFSET_MS;
  const buckets = Array.from({ length: days }, (_, i) => colombiaDay(today - (days - 1 - i) * DAY));
  return { hourly: false, from: new Date(today - (days - 1) * DAY), previousFrom: new Date(today - (2 * days - 1) * DAY), buckets };
}

const SHARED_NAMES: Array<[RegExp, (m: string) => string]> = [
  [/^gateway-(.+)$/, (m) => `Gateway openclaw (${m})`],
  [/^decider-(.+)$/, (m) => `Decisor Strands (${m})`],
  [/^services-(.+)$/, (m) => `Otros servicios (${m})`],
  [/^console-(.+)$/, (m) => `Consola y scripts (${m})`],
];
function displayName(code: string, names: Map<string, string>): string {
  for (const [pattern, label] of SHARED_NAMES) {
    const m = pattern.exec(code);
    if (m) return label(m[1]);
  }
  return names.get(code) ?? code;
}
const isSharedCode = (code: string) => SHARED_NAMES.some(([pattern]) => pattern.test(code));

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const i = Math.floor(s.length / 2);
  return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2;
}

/**
 * Account of each agent. First by the hash of its token (a license can have several tokens). An agent
 * without hash (openclaw) takes the account whose weekly window ends at the same time with the same use.
 */
export function resolveAccounts(
  hashes: Map<string, string>,
  quotas: AccountQuotaRow[],
  licenses: Map<string, string>,
  nameOf: (agent: string) => string = (agent) => agent
): Map<string, { alias: string; label: string }> {
  const out = new Map<string, { alias: string; label: string }>();
  for (const [agent, hash] of hashes) {
    const license = licenses.get(hash);
    out.set(agent, license ? { alias: license, label: `Cuenta ${license}` } : { alias: hash.slice(0, 6), label: `Cuenta ${hash.slice(0, 6)}` });
  }
  const known: Array<{ quota: AccountQuotaRow; account: { alias: string; label: string } }> = [];
  for (const quota of quotas) {
    const account = out.get(quota.agent);
    if (account) known.push({ quota, account });
  }
  for (const quota of [...quotas].sort((a, b) => a.agent.localeCompare(b.agent))) {
    if (out.has(quota.agent) || !quota.weekResetAt) continue;
    const match = known.find(
      (k) => k.quota.weekResetAt === quota.weekResetAt && Math.abs((k.quota.weekPct ?? 0) - (quota.weekPct ?? 0)) <= 5
    );
    const account = match?.account ?? { alias: `agent-${quota.agent}`, label: `Cuenta de ${nameOf(quota.agent)}` };
    out.set(quota.agent, account);
    known.push({ quota, account });
  }
  return out;
}

/** Expected % at the end of the week if the pace does not change; null on the first day of the window. */
export function projectWeek(pct: number | null, resetAt: string | null, now: Date): number | null {
  if (pct == null || !resetAt) return null;
  const elapsed = 7 * DAY - (Date.parse(resetAt) - now.getTime());
  if (elapsed < DAY || elapsed > 7 * DAY) return null;
  return Math.round((pct * 7 * DAY) / elapsed);
}

export type ReportInput = {
  now: Date;
  buckets: string[];
  /** Rows of the current and the previous period; those before the first bucket are the previous one. */
  tokens: TokenRow[];
  hasPrevious: boolean;
  machines: MachineRow[];
  memory: MemoryPoint[];
  realUse: RealUseRow[];
  agents: AgentInfo[];
  quotas: AccountQuotaRow[];
  licenses: Map<string, string>;
  collectors: CollectorRow[];
};

export function buildReport(input: ReportInput): AgentUsageReport {
  const names = new Map(input.agents.map((a) => [a.code, a.name]));
  const index = new Map(input.buckets.map((b, i) => [b, i]));
  const rows = new Map<string, AgentUsage>();
  const previous = new Map<string, number>();

  const hashes = new Map<string, string>();
  for (const t of input.tokens) if (t.accountHash) hashes.set(t.agent, t.accountHash);
  for (const m of input.machines) if (m.accountHash) hashes.set(m.agent, m.accountHash);
  const accounts = resolveAccounts(hashes, input.quotas, input.licenses, (agent) => displayName(agent, names));

  const rowOf = (agent: string, platform: Platform, machine: string): AgentUsage => {
    const key = `${agent}|${platform}`;
    let row = rows.get(key);
    if (!row) {
      row = {
        key, code: agent, name: displayName(agent, names), platform, machine, isShared: isSharedCode(agent), isOnline: false,
        memBytes: 0, sharedMemBytes: 0, cpuPct: null, processes: 0, points: 0, usd: 0,
        tokens: { input: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, output: 0 }, requests: 0, turns: 0,
        modes: { interactive: 0, subagent: 0, background: 0, bridge: 0 }, models: [], account: accounts.get(agent)?.alias ?? null,
        previousPoints: null, messages: 0, people: 0, conversations: 0, pointsPerConversation: null,
        series: input.buckets.map(() => 0), memorySeries: input.buckets.map(() => null), isLowUse: false,
      };
      rows.set(key, row);
    }
    return row;
  };

  for (const m of input.machines) {
    const row = rowOf(m.agent, m.platform, m.machine);
    row.machine = m.machine;
    row.isShared = m.isShared;
    row.isOnline = m.isOnline;
    row.memBytes = m.memBytes;
    row.sharedMemBytes = m.sharedMemBytes;
    row.cpuPct = m.cpuPct == null ? null : Math.round((m.cpuPct + m.sharedCpuPct) * 100) / 100;
    row.processes = m.processes;
  }
  const accountPoints = new Map<string, number>();
  for (const t of input.tokens) {
    const usd = estimatedUsd(t.model, t) ?? 0;
    const points = usd / POINT_USD;
    const i = index.get(t.bucket);
    if (i === undefined) {
      if (t.bucket < input.buckets[0]) previous.set(`${t.agent}|${t.platform}`, (previous.get(`${t.agent}|${t.platform}`) ?? 0) + points);
      continue;
    }
    const row = rowOf(t.agent, t.platform, t.machine);
    row.points += points;
    row.usd += usd;
    row.requests += t.requests;
    row.turns += t.turns;
    row.modes[t.mode] += points;
    row.series[i] += points;
    for (const k of ['input', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h', 'output'] as const) row.tokens[k] += t[k];
    if (t.model) {
      const model = row.models.find((x) => x.model === t.model);
      if (model) {
        model.points += points;
        model.requests += t.requests;
      } else row.models.push({ model: t.model, points, requests: t.requests });
    }
    const alias = (t.accountHash && input.licenses.get(t.accountHash)) || (t.accountHash ? t.accountHash.slice(0, 6) : accounts.get(t.agent)?.alias);
    if (alias) accountPoints.set(alias, (accountPoints.get(alias) ?? 0) + points);
  }
  for (const m of input.memory) {
    const row = rows.get(`${m.agent}|${m.platform}`);
    const i = index.get(m.bucket);
    if (row && i !== undefined) row.memorySeries[i] = m.memBytes;
  }
  // Real use belongs to the agent, not to the platform: it goes to its row with most consumption.
  for (const u of input.realUse) {
    const row = [...rows.values()].filter((r) => r.code === u.agent).sort((a, b) => b.points - a.points)[0];
    if (!row) continue;
    Object.assign(row, { messages: u.messages, people: u.people, conversations: u.conversations });
    row.pointsPerConversation = u.conversations ? row.points / u.conversations : null;
  }
  const list = [...rows.values()].sort((a, b) => b.points - a.points || b.memBytes - a.memBytes);
  const own = list.filter((r) => !r.isShared);
  const typical = median(own.map((r) => r.pointsPerConversation).filter((v): v is number => v !== null && v > 0));
  for (const r of list) {
    if (input.hasPrevious) r.previousPoints = previous.get(r.key) ?? 0;
    r.models.sort((a, b) => b.points - a.points);
    r.isLowUse =
      !r.isShared && r.points >= 1 && (r.conversations === 0 || (typical !== null && r.pointsPerConversation !== null && r.pointsPerConversation > 3 * typical));
  }

  const byAlias = new Map<string, AccountUsage>();
  for (const [agent, account] of accounts) {
    let a = byAlias.get(account.alias);
    if (!a) {
      a = { ...account, weekPct: null, weekResetAt: null, projectedPct: null, fiveHourPct: null, fiveHourResetAt: null, measuredAt: null, agents: [], points: accountPoints.get(account.alias) ?? 0 };
      byAlias.set(account.alias, a);
    }
    a.agents.push(displayName(agent, names));
    const q = input.quotas.find((x) => x.agent === agent);
    if (q && (!a.measuredAt || (q.measuredAt ?? '') > a.measuredAt)) {
      Object.assign(a, { weekPct: q.weekPct, weekResetAt: q.weekResetAt, fiveHourPct: q.fiveHourPct, fiveHourResetAt: q.fiveHourResetAt, measuredAt: q.measuredAt });
    }
  }
  const accountList = [...byAlias.values()].sort((a, b) => (b.weekPct ?? -1) - (a.weekPct ?? -1));
  for (const a of accountList) {
    a.agents.sort((x, y) => x.localeCompare(y, 'es'));
    a.projectedPct = projectWeek(a.weekPct, a.weekResetAt, input.now);
  }

  const platforms = (['claude-code', 'openclaw', 'strands'] as const).flatMap((platform): PlatformUsage[] => {
    const members = own.filter((r) => r.platform === platform);
    if (!members.length) return [];
    const running = members.filter((r) => r.isOnline);
    const mean = (pick: (r: AgentUsage) => number) => (running.length ? running.reduce((s, r) => s + pick(r), 0) / running.length : 0);
    const points = members.reduce((s, r) => s + r.points, 0);
    const conversations = members.reduce((s, r) => s + r.conversations, 0);
    return [{
      platform, agents: members.length, avgMemBytes: Math.round(mean((r) => r.memBytes + r.sharedMemBytes)), avgCpuPct: mean((r) => r.cpuPct ?? 0),
      points, conversations, pointsPerConversation: conversations ? points / conversations : null,
    }];
  });

  const sum = (pick: (r: AgentUsage) => number) => list.reduce((s, r) => s + pick(r), 0);
  return {
    buckets: input.buckets,
    agents: list,
    accounts: accountList,
    platforms,
    totals: {
      memBytes: sum((r) => r.memBytes), points: sum((r) => r.points), usd: sum((r) => r.usd),
      previousPoints: input.hasPrevious ? [...previous.values()].reduce((a, b) => a + b, 0) : null,
      messages: own.reduce((s, r) => s + r.messages, 0), conversations: own.reduce((s, r) => s + r.conversations, 0),
      online: own.filter((r) => r.isOnline).length, agents: own.length,
    },
    medianPointsPerConversation: typical,
    collectors: input.collectors,
  };
}

// --------------------------------------------------------------------------- alerts

export const AGENT_ALERT_THRESHOLDS = {
  /** % of the weekly quota of an account. */
  account: { warning: 80, critical: 95 },
  /** Consumption of the last 24 hours against the daily average of the agent itself. */
  usage: { minDays: 4, factor: 3, minPoints: 5 },
  memory: { minDays: 3, factor: 2, minBytes: 2 * 1024 ** 3 },
} as const;

const number = (n: number, digits = 1) => new Intl.NumberFormat('es-CO', { maximumFractionDigits: digits }).format(n);
const gb = (bytes: number) => `${number(bytes / 1024 ** 3)} GB`;

/** `report` = last 24 hours; `history` = points and memory per complete day of each agent key (oldest first). */
export function evaluateAgentAlerts(report: AgentUsageReport, history: Map<string, { points: number[]; memBytes: number[] }>): EarlyWarning[] {
  const T = AGENT_ALERT_THRESHOLDS;
  const out: EarlyWarning[] = [];
  for (const a of report.accounts) {
    if (a.weekPct == null || a.weekPct < T.account.warning) continue;
    const severity = a.weekPct >= T.account.critical ? 'critical' : 'warning';
    out.push({
      key: `agent-account-${a.alias}-${(a.weekResetAt ?? '').slice(0, 10)}`,
      rule: 'agent-account',
      severity,
      title: `${a.label}: ${number(a.weekPct, 0)} % del cupo semanal de Claude`,
      happening: `La cuenta lleva ${number(a.weekPct, 0)} % del cupo de la semana. La usan: ${a.agents.join(', ')}.`,
      why: 'Varios agentes comparten la misma cuenta, o uno de ellos consume más de lo normal.',
      risk: 'Al llegar al 100 %, todos los agentes de esta cuenta dejan de responder hasta que se renueve el cupo.',
      action: 'Mire en la pestaña Agentes cuál consume más. Aplace las tareas pesadas o pase un agente a otra cuenta.',
    });
  }
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  for (const r of report.agents) {
    const past = history.get(r.key);
    if (!past) continue;
    if (past.points.length >= T.usage.minDays && !r.isShared) {
      const usual = mean(past.points);
      if (r.points >= T.usage.minPoints && r.points > T.usage.factor * usual) {
        out.push({
          key: `agent-usage-${r.code}`,
          rule: 'agent-usage',
          severity: 'warning',
          title: `${r.name} consume más de lo normal`,
          happening: `En las últimas 24 horas consumió ${number(r.points)} puntos. Su promedio diario es ${number(usual)}.`,
          why: 'Una tarea larga, muchos subagentes o una conversación muy extensa.',
          risk: 'Puede agotar el cupo de la cuenta que comparte con otros agentes.',
          action: 'Revise qué está haciendo el agente y si la tarea sigue siendo necesaria.',
        });
      }
    }
    if (past.memBytes.length >= T.memory.minDays) {
      const usual = mean(past.memBytes);
      if (r.memBytes >= T.memory.minBytes && r.memBytes > T.memory.factor * usual) {
        out.push({
          key: `agent-memory-${r.code}`,
          rule: 'agent-memory',
          severity: 'warning',
          title: `${r.name} usa más memoria de lo normal`,
          happening: `Usa ${gb(r.memBytes)}. Su promedio diario es ${gb(usual)}.`,
          why: 'Suele haber conectores que quedaron abiertos de sesiones anteriores.',
          risk: 'El equipo se queda sin memoria y todos sus agentes responden lento.',
          action: 'Reinicie el agente en un momento sin conversaciones activas.',
        });
      }
    }
  }
  return out;
}
