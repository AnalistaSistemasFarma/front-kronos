/**
 * Capacity semaphore, head-blocker alerts and weekly capacity report of the Monitor del sistema.
 *
 * PURE module (no SQL, no fetch) so every rule is unit-tested. The SQL lives in capacityProbe.ts
 * (DMV reads) and capacityStore.ts (tables); capacityJob.ts runs the cycle inside the collector.
 *
 * Approved by Nicolás Rivera (SynerLink prod conv 1 msg 46730, 2026-12-04) after two blocking
 * incidents in KRONOSDB (parallel UPDATE chat_message SET read_at).
 */
import type { EarlyWarning, WarningSeverity } from './earlyWarnings';
import { brandName, brandText } from '../brand/config';

export type CapacityTone = 'ok' | 'warning' | 'critical' | 'idle';

/** Thresholds of the capacity semaphore (yellow / red). */
export const CAPACITY_THRESHOLDS = {
  blocked: { warning: 1, critical: 6, criticalWaitMs: 120_000 },
  sqlCpuPeakPct: { warning: 60, critical: 80 },
  pageLifeSec: { warning: 1000, critical: 300 },
  topQueryGrowthPct: { warning: 50, critical: 100 },
  diskFreePct: { warning: 20, critical: 10 },
  diskDaysToFull: { warning: 60, critical: 30 },
  appP95Ms: { warning: 1000, critical: 3000 },
  /** Pool queue: any minute = yellow; two or more minutes in a row (more than 1 minute) = red. */
  poolPendingRunMin: { critical: 2 },
  hostCpuPct: { warning: 70, critical: 85 },
  hostMemPct: { warning: 70, critical: 85 },
  /** Monthly growth above this is flagged (informative indicator). */
  monthlyGrowthPct: { warning: 30, critical: 60 },
} as const;

/** Head-blocker alert thresholds (1-minute probe). */
export const BLOCKER_THRESHOLDS = {
  warningWaitMs: 60_000,
  criticalBlocked: 5,
  criticalWaitMs: 120_000,
  openTxSec: 60,
  maxOpenTxAlerts: 3,
} as const;

/** Peak hours in Colombia (UTC-5, no daylight saving): 08:00–12:00 and 14:00–18:00, Monday to Friday. */
export const PEAK_HOURS_COT = [8, 9, 10, 11, 14, 15, 16, 17] as const;
export const COT_OFFSET_HOURS = -5;

// ---------------------------------------------------------------------------
// Blocking chains (1-minute probe)
// ---------------------------------------------------------------------------

export type BlockingRequestRow = {
  sessionId: number;
  blockingSessionId: number;
  status: string | null;
  command: string | null;
  waitType: string | null;
  waitMs: number;
  openTransactions: number;
  loginName: string | null;
  hostName: string | null;
  programName: string | null;
  databaseName: string | null;
  statement: string | null;
  sessionStart: string | null;
};

export type IdleBlockerRow = {
  sessionId: number;
  status: string | null;
  loginName: string | null;
  hostName: string | null;
  programName: string | null;
  databaseName: string | null;
  openTransactions: number;
  lastStatement: string | null;
  sessionStart: string | null;
};

export type OpenTxRow = {
  sessionId: number;
  openSec: number;
  status: string | null;
  loginName: string | null;
  hostName: string | null;
  programName: string | null;
  databaseName: string | null;
  openTransactions: number;
  lastStatement: string | null;
  sessionStart: string | null;
};

export type HeadBlocker = {
  sessionId: number;
  /** Longest chain below this head (1 = it blocks the victims directly). */
  chainDepth: number;
  blockedCount: number;
  maxWaitMs: number;
  loginName: string | null;
  hostName: string | null;
  programName: string | null;
  command: string | null;
  status: string | null;
  waitType: string | null;
  openTransactions: number;
  openTxSec: number | null;
  databaseName: string | null;
  sqlText: string | null;
  sessionStart: string | null;
};

export type BlockingSnapshot = {
  heads: HeadBlocker[];
  openTx: OpenTxRow[];
};

/**
 * Groups blocked requests by their head blocker (the session that blocks others and is not
 * blocked itself). Cycles end at the first repeated session.
 */
export function buildHeadBlockers(
  requests: BlockingRequestRow[],
  idleBlockers: IdleBlockerRow[],
  openTx: OpenTxRow[] = []
): HeadBlocker[] {
  const blockedBy = new Map<number, number>();
  for (const r of requests) {
    if (r.blockingSessionId > 0 && r.blockingSessionId !== r.sessionId) blockedBy.set(r.sessionId, r.blockingSessionId);
  }
  const bySession = new Map<number, BlockingRequestRow>();
  for (const r of requests) bySession.set(r.sessionId, r);
  const idle = new Map<number, IdleBlockerRow>();
  for (const b of idleBlockers) idle.set(b.sessionId, b);
  const txAge = new Map<number, number>();
  for (const t of openTx) txAge.set(t.sessionId, Math.max(txAge.get(t.sessionId) ?? 0, t.openSec));

  const walk = (sessionId: number): { head: number; depth: number } => {
    const seen = new Set<number>([sessionId]);
    let current = sessionId;
    let depth = 0;
    while (blockedBy.has(current)) {
      const next = blockedBy.get(current)!;
      depth += 1;
      if (seen.has(next)) return { head: next, depth };
      seen.add(next);
      current = next;
    }
    return { head: current, depth };
  };

  const heads = new Map<number, HeadBlocker>();
  for (const r of requests) {
    if (!blockedBy.has(r.sessionId)) continue;
    const { head: headId, depth } = walk(r.sessionId);
    let head = heads.get(headId);
    if (!head) {
      const running = bySession.get(headId);
      const sleeping = idle.get(headId);
      head = {
        sessionId: headId,
        chainDepth: 0,
        blockedCount: 0,
        maxWaitMs: 0,
        loginName: running?.loginName ?? sleeping?.loginName ?? null,
        hostName: running?.hostName ?? sleeping?.hostName ?? null,
        programName: running?.programName ?? sleeping?.programName ?? null,
        command: running?.command ?? null,
        status: running?.status ?? sleeping?.status ?? null,
        waitType: running?.waitType ?? null,
        openTransactions: running?.openTransactions ?? sleeping?.openTransactions ?? 0,
        openTxSec: txAge.get(headId) ?? null,
        databaseName: running?.databaseName ?? sleeping?.databaseName ?? null,
        sqlText: running?.statement ?? sleeping?.lastStatement ?? null,
        sessionStart: running?.sessionStart ?? sleeping?.sessionStart ?? null,
      };
      heads.set(headId, head);
    }
    head.blockedCount += 1;
    head.chainDepth = Math.max(head.chainDepth, depth);
    head.maxWaitMs = Math.max(head.maxWaitMs, r.waitMs);
  }
  return [...heads.values()].sort((a, b) => b.blockedCount - a.blockedCount || b.maxWaitMs - a.maxWaitMs);
}

const fmt = (n: number, digits = 0) => new Intl.NumberFormat('es-CO', { maximumFractionDigits: digits }).format(n);
const secondsText = (ms: number) => (ms >= 120_000 ? `${fmt(ms / 60_000, 1)} min` : `${fmt(ms / 1000)} s`);
const oneLine = (text: string | null, max = 300) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function whoText(h: { loginName: string | null; hostName: string | null; programName: string | null }): string {
  const parts = [h.loginName && `usuario ${h.loginName}`, h.hostName && `equipo ${h.hostName}`, h.programName && `programa ${h.programName}`];
  return parts.filter(Boolean).join(', ') || 'origen desconocido';
}

/**
 * Alerts of the 1-minute blocking probe.
 *  - warning: requests blocked for more than 1 minute (wait >= 60 s, or blocking seen in the
 *    previous probe too);
 *  - critical: more than 5 blocked requests, or a wait above 2 minutes;
 *  - warning: a user transaction open more than 60 s (top 3, oldest first).
 * Each incident has its own key (session + login time), so a new incident always notifies.
 */
export function evaluateBlockerAlerts(snapshot: BlockingSnapshot, blockedInPreviousProbe: boolean): EarlyWarning[] {
  const T = BLOCKER_THRESHOLDS;
  const out: EarlyWarning[] = [];
  const totalBlocked = snapshot.heads.reduce((acc, h) => acc + h.blockedCount, 0);
  const maxWait = snapshot.heads.reduce((acc, h) => Math.max(acc, h.maxWaitMs), 0);

  if (totalBlocked > 0) {
    const critical = totalBlocked > T.criticalBlocked || maxWait > T.criticalWaitMs;
    const sustained = maxWait >= T.warningWaitMs || blockedInPreviousProbe;
    if (critical || sustained) {
      const head = snapshot.heads[0];
      const severity: WarningSeverity = critical ? 'critical' : 'warning';
      const statement = oneLine(head.sqlText);
      out.push({
        key: `sql-head-blocker-${head.sessionId}-${head.sessionStart ?? 'x'}`,
        rule: 'sql-head-blocker',
        severity,
        title:
          totalBlocked === 1
            ? `La sesión ${head.sessionId} de SQL bloquea una consulta de ${brandName()} hace ${secondsText(maxWait)}`
            : `La sesión ${head.sessionId} de SQL bloquea ${fmt(totalBlocked)} consultas de ${brandName()}`,
        happening:
          `${fmt(totalBlocked)} consulta(s) esperan. La espera más larga es de ${secondsText(maxWait)}. ` +
          `Sesión que bloquea: ${head.sessionId} (${whoText(head)}). ` +
          (statement ? `Sentencia: ${statement}` : 'No se pudo leer la sentencia.'),
        why: 'Una consulta o transacción larga tiene tablas tomadas. Las demás hacen fila detrás de ella.',
        risk: brandText('Las pantallas que usan esas tablas se congelan. Las conexiones se agotan y SynerLink deja de responder.'),
        action:
          'Abra Monitor del sistema, pestaña Capacidad, sección Bloqueos capturados. Revise la sentencia. Si no se libera, el DBA termina la sesión que bloquea.',
      });
    }
  }

  const longTx = snapshot.openTx
    .filter((t) => t.openSec > T.openTxSec)
    .sort((a, b) => b.openSec - a.openSec)
    .slice(0, T.maxOpenTxAlerts);
  for (const t of longTx) {
    const statement = oneLine(t.lastStatement);
    out.push({
      key: `sql-open-tx-${t.sessionId}-${t.sessionStart ?? 'x'}`,
      rule: 'sql-open-tx',
      severity: 'warning',
      title: `La sesión ${t.sessionId} tiene una transacción abierta hace ${secondsText(t.openSec * 1000)}`,
      happening:
        `Origen: ${whoText(t)}. Estado de la sesión: ${t.status ?? 'desconocido'}. ` +
        (statement ? `Última sentencia: ${statement}` : 'No se pudo leer la última sentencia.'),
      why: 'Un script o una aplicación abrió una transacción y no la cerró con COMMIT o ROLLBACK.',
      risk: 'La transacción retiene bloqueos. Las consultas que usan esas filas quedan en espera.',
      action: 'Identifique el origen. Pida cerrar la transacción. Si no responde, el DBA termina la sesión.',
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Trends
// ---------------------------------------------------------------------------

export type TrendPoint = { at: number; value: number };

/** Least-squares slope (value per day) of points with `at` in epoch ms. Null with fewer than 3 points. */
export function slopePerDay(points: TrendPoint[]): number | null {
  if (points.length < 3) return null;
  const xs = points.map((p) => p.at / 86_400_000);
  const ys = points.map((p) => p.value);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i += 1) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  if (den === 0) return null;
  return num / den;
}

/**
 * Days until `current` crosses `limit` at `slope` per day. `rising` = the limit is above (CPU);
 * otherwise below (free disk, page life). Null when the trend moves away from the limit.
 */
export function daysToLimit(current: number | null, slope: number | null, limit: number, rising: boolean): number | null {
  if (current == null || slope == null) return null;
  if (rising ? current >= limit : current <= limit) return 0;
  if (rising ? slope <= 0 : slope >= 0) return null;
  const days = (limit - current) / slope;
  return Number.isFinite(days) && days >= 0 ? Math.round(days) : null;
}

function levelAbove(value: number | null, t: { warning: number; critical: number }): CapacityTone {
  if (value == null) return 'idle';
  if (value >= t.critical) return 'critical';
  if (value >= t.warning) return 'warning';
  return 'ok';
}

function levelBelow(value: number | null, t: { warning: number; critical: number }): CapacityTone {
  if (value == null) return 'idle';
  if (value < t.critical) return 'critical';
  if (value < t.warning) return 'warning';
  return 'ok';
}

const TONE_RANK: Record<CapacityTone, number> = { critical: 3, warning: 2, ok: 1, idle: 0 };
export function worstTone(tones: CapacityTone[]): CapacityTone {
  return tones.reduce<CapacityTone>((acc, t) => (TONE_RANK[t] > TONE_RANK[acc] ? t : acc), 'idle');
}

// ---------------------------------------------------------------------------
// Capacity semaphore
// ---------------------------------------------------------------------------

export type DailyPoint = { day: string; value: number };

export type CapacityInput = {
  now: Date;
  blocking: {
    /** Highest number of blocked requests in one minute, last 24 h. */
    peakBlocked24h: number | null;
    maxWaitMs24h: number | null;
    minutesWithBlocking24h: number | null;
    /** Minutes with blocking per day, last 7 days. */
    daily: DailyPoint[];
    probeActive: boolean;
  };
  sqlCpuPeak: { avg7d: number | null; daily: DailyPoint[] };
  pageLife: { latest: number | null; minPeak7d: number | null; daily: DailyPoint[] };
  topQueries: {
    rows: Array<{
      queryHash: string;
      statement: string;
      executions: number;
      avgLogicalReads: number;
      totalLogicalReads: number;
      isNew: boolean | null;
      growthPct: number | null;
    }>;
    sampledAt: string | null;
    historyDays: number;
  };
  volumes: Array<{
    mountPoint: string;
    totalMb: number;
    freeMb: number;
    /** Daily free MB (last value of each day), last 14 days. */
    daily: DailyPoint[];
  }>;
  appP95Peak: { avg7d: number | null; daily: DailyPoint[] };
  poolPending: { minutesWithQueue24h: number | null; longestRunMin: number | null; maxPending24h: number | null };
  host: {
    name: string | null;
    cpuPeak7d: number | null;
    memPeak7d: number | null;
    cpuDaily: DailyPoint[];
    memDaily: DailyPoint[];
  };
  growth: Array<{ metric: 'users' | 'messages' | 'requests'; months: Array<{ month: string; value: number }> }>;
};

export type CapacityIndicator = {
  key: string;
  label: string;
  group: 'sql' | 'app' | 'host' | 'growth';
  value: string;
  tone: CapacityTone;
  detail: string;
  thresholds: string;
  /** Trend in words (per day or per month). */
  trend: string | null;
  daysToLimit: number | null;
};

export type CapacityReport = {
  generatedAt: string;
  tone: CapacityTone;
  indicators: CapacityIndicator[];
};

const pctText = (n: number | null) => (n == null ? 'Sin datos' : `${fmt(n, 1)} %`);
const msText = (n: number | null) => (n == null ? 'Sin datos' : n >= 1000 ? `${fmt(n / 1000, 2)} s` : `${fmt(n)} ms`);
const gbText = (mb: number) => `${fmt(mb / 1024, 1)} GB`;

function toPoints(daily: DailyPoint[]): TrendPoint[] {
  return daily
    .map((d) => ({ at: Date.parse(`${d.day}T12:00:00Z`), value: d.value }))
    .filter((p) => Number.isFinite(p.at) && Number.isFinite(p.value));
}

function trendText(slope: number | null, unit: string, digits = 1): string | null {
  if (slope == null) return null;
  if (Math.abs(slope) < 10 ** -digits) return 'Estable';
  return `${slope > 0 ? 'Sube' : 'Baja'} ${fmt(Math.abs(slope), digits)} ${unit} por día`;
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('es-CO', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** Linear projection `ahead` months after the last full month (least squares on full months). */
export function projectMonths(values: number[], ahead: number): number[] {
  const n = values.length;
  if (n < 2) return [];
  const mx = (n - 1) / 2;
  const my = values.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  values.forEach((v, i) => {
    num += (i - mx) * (v - my);
    den += (i - mx) ** 2;
  });
  const slope = num / den;
  // Projection from the fitted line (not from the last point), so one odd month does not dominate.
  return Array.from({ length: ahead }, (_, k) => Math.max(0, Math.round(my + slope * (n - 1 + k + 1 - mx))));
}

const GROWTH_LABEL: Record<'users' | 'messages' | 'requests', string> = {
  users: 'Usuarios nuevos por mes',
  messages: 'Mensajes de chat por mes',
  requests: 'Solicitudes nuevas por mes',
};

export function buildCapacityReport(input: CapacityInput): CapacityReport {
  const T = CAPACITY_THRESHOLDS;
  const indicators: CapacityIndicator[] = [];

  // 1. Blocked requests (1-minute probe, last 24 h).
  {
    const b = input.blocking;
    const peak = b.peakBlocked24h;
    let tone: CapacityTone = 'idle';
    if (peak != null) {
      tone =
        peak >= T.blocked.critical || (b.maxWaitMs24h ?? 0) > T.blocked.criticalWaitMs
          ? 'critical'
          : peak >= T.blocked.warning
            ? 'warning'
            : 'ok';
    }
    const slope = slopePerDay(toPoints(b.daily));
    indicators.push({
      key: 'blocked',
      label: 'Consultas bloqueadas (24 h)',
      group: 'sql',
      value: peak == null ? 'Sin datos' : `${fmt(peak)} como máximo`,
      tone,
      detail: !b.probeActive
        ? 'La captura de bloqueos no está activa en este momento.'
        : peak
          ? `${fmt(b.minutesWithBlocking24h ?? 0)} minuto(s) con bloqueo. Espera más larga: ${msText(b.maxWaitMs24h)}.`
          : 'Sin bloqueos en las últimas 24 horas.',
      thresholds: 'Amarillo: 1 o más. Rojo: 6 o más, o una espera de más de 2 min.',
      trend: trendText(slope, 'min con bloqueo'),
      daysToLimit: null,
    });
  }

  // 2. SQL CPU, peak hours.
  {
    const c = input.sqlCpuPeak;
    const slope = slopePerDay(toPoints(c.daily));
    indicators.push({
      key: 'sql-cpu',
      label: 'CPU de SQL Server en horas pico',
      group: 'sql',
      value: pctText(c.avg7d),
      tone: levelAbove(c.avg7d, T.sqlCpuPeakPct),
      detail: 'Promedio de lunes a viernes, 8:00 a 12:00 y 14:00 a 18:00, últimos 7 días.',
      thresholds: 'Amarillo: 60 %. Rojo: 80 %.',
      trend: trendText(slope, 'puntos'),
      daysToLimit: daysToLimit(c.avg7d, slope, T.sqlCpuPeakPct.critical, true),
    });
  }

  // 3. Page life expectancy.
  {
    const p = input.pageLife;
    const slope = slopePerDay(toPoints(p.daily));
    const ref = p.minPeak7d ?? p.latest;
    indicators.push({
      key: 'page-life',
      label: 'Vida de página en memoria (PLE)',
      group: 'sql',
      value: p.latest == null ? 'Sin datos' : `${fmt(p.latest)} s ahora`,
      tone: levelBelow(ref, T.pageLifeSec),
      detail:
        p.minPeak7d == null
          ? 'Tiempo que una página de datos se queda en memoria. Si baja, SQL lee más del disco.'
          : `Mínimo en horas pico (7 días): ${fmt(p.minPeak7d)} s. Si baja, SQL lee más del disco.`,
      thresholds: 'Amarillo: menos de 1.000 s. Rojo: menos de 300 s.',
      trend: trendText(slope, 's', 0),
      daysToLimit: daysToLimit(p.latest, slope, T.pageLifeSec.critical, false),
    });
  }

  // 4. Top-10 queries by logical reads.
  {
    const q = input.topQueries;
    const newCount = q.rows.filter((r) => r.isNew === true).length;
    const maxGrowth = q.rows.reduce<number | null>((acc, r) => (r.growthPct == null ? acc : Math.max(acc ?? r.growthPct, r.growthPct)), null);
    let tone: CapacityTone = q.rows.length ? 'ok' : 'idle';
    if (maxGrowth != null && maxGrowth >= T.topQueryGrowthPct.critical) tone = 'critical';
    else if (newCount > 0 || (maxGrowth != null && maxGrowth >= T.topQueryGrowthPct.warning)) tone = 'warning';
    indicators.push({
      key: 'top-queries',
      label: 'Las 10 consultas con más lecturas',
      group: 'sql',
      value: !q.rows.length ? 'Sin datos' : newCount ? `${fmt(newCount)} nueva(s) en el top` : 'Sin cambios en el top',
      tone,
      detail:
        q.historyDays < 7
          ? `Hay ${fmt(q.historyDays)} día(s) de histórico. La comparación semanal necesita 7 días.`
          : maxGrowth == null
            ? 'Sin datos de la semana anterior para comparar.'
            : `Mayor crecimiento semanal de lecturas por ejecución: ${fmt(maxGrowth)} %.`,
      thresholds: 'Amarillo: una consulta nueva en el top o crecimiento de 50 %. Rojo: crecimiento de 100 %.',
      trend: null,
      daysToLimit: null,
    });
  }

  // 5. Disk free per volume of the database server.
  for (const v of input.volumes) {
    const freePct = v.totalMb > 0 ? (v.freeMb / v.totalMb) * 100 : null;
    const slope = slopePerDay(toPoints(v.daily));
    const days = daysToLimit(v.freeMb, slope, 0, false);
    let tone = levelBelow(freePct, T.diskFreePct);
    if (days != null && days < T.diskDaysToFull.critical) tone = 'critical';
    else if (days != null && days < T.diskDaysToFull.warning && tone === 'ok') tone = 'warning';
    indicators.push({
      key: `disk-${v.mountPoint}`,
      label: `Disco ${v.mountPoint.replace(/\\$/, '')} del servidor de base de datos`,
      group: 'sql',
      value: freePct == null ? 'Sin datos' : `${fmt(freePct, 1)} % libre`,
      tone,
      detail: `${gbText(v.freeMb)} libres de ${gbText(v.totalMb)}.` + (days != null ? ` Con la tendencia actual se llena en ${fmt(days)} día(s).` : ''),
      thresholds: 'Amarillo: menos de 20 % o lleno en menos de 60 días. Rojo: menos de 10 % o lleno en menos de 30 días.',
      trend: slope == null ? null : trendText(-slope / 1024, 'GB usados', 2),
      daysToLimit: days,
    });
  }
  if (!input.volumes.length) {
    indicators.push({
      key: 'disk',
      label: 'Discos del servidor de base de datos',
      group: 'sql',
      value: 'Sin datos',
      tone: 'idle',
      detail: 'Aún no hay lecturas de disco. El colector las toma cada hora.',
      thresholds: 'Amarillo: menos de 20 % libre. Rojo: menos de 10 % libre o lleno en menos de 30 días.',
      trend: null,
      daysToLimit: null,
    });
  }

  // 6. App p95.
  {
    const a = input.appP95Peak;
    const slope = slopePerDay(toPoints(a.daily));
    indicators.push({
      key: 'app-p95',
      label: brandText('Tiempo de respuesta p95 de SynerLink'),
      group: 'app',
      value: msText(a.avg7d),
      tone: levelAbove(a.avg7d, T.appP95Ms),
      detail: 'El 95 % de las peticiones responde en este tiempo o menos. Horas pico, últimos 7 días.',
      thresholds: 'Amarillo: más de 1 s. Rojo: más de 3 s.',
      trend: trendText(slope, 'ms', 0),
      daysToLimit: daysToLimit(a.avg7d, slope, T.appP95Ms.critical, true),
    });
  }

  // 7. Connection pool queue.
  {
    const p = input.poolPending;
    let tone: CapacityTone = 'idle';
    if (p.minutesWithQueue24h != null) {
      tone =
        (p.longestRunMin ?? 0) >= T.poolPendingRunMin.critical ? 'critical' : p.minutesWithQueue24h > 0 ? 'warning' : 'ok';
    }
    indicators.push({
      key: 'pool-pending',
      label: 'Fila para conexión a SQL (24 h)',
      group: 'app',
      value: p.minutesWithQueue24h == null ? 'Sin datos' : p.minutesWithQueue24h ? `${fmt(p.minutesWithQueue24h)} minuto(s) con fila` : 'Sin fila',
      tone,
      detail:
        p.minutesWithQueue24h
          ? `Racha más larga: ${fmt(p.longestRunMin ?? 0)} minuto(s). Máximo en espera: ${fmt(p.maxPending24h ?? 0)} petición(es).`
          : 'Peticiones que esperan una conexión libre del pool de SQL de la aplicación.',
      thresholds: 'Amarillo: cualquier minuto con fila. Rojo: fila más de 1 minuto seguido.',
      trend: null,
      daysToLimit: null,
    });
  }

  // 8. Application server CPU and RAM.
  {
    const h = input.host;
    const host = h.name ?? 'servidor de la aplicación';
    const cpuSlope = slopePerDay(toPoints(h.cpuDaily));
    const memSlope = slopePerDay(toPoints(h.memDaily));
    indicators.push({
      key: 'host-cpu',
      label: `CPU de ${host} en horas pico`,
      group: 'host',
      value: pctText(h.cpuPeak7d),
      tone: levelAbove(h.cpuPeak7d, T.hostCpuPct),
      detail: 'Promedio en horas pico, últimos 7 días.',
      thresholds: 'Amarillo: 70 %. Rojo: 85 %.',
      trend: trendText(cpuSlope, 'puntos'),
      daysToLimit: daysToLimit(h.cpuPeak7d, cpuSlope, T.hostCpuPct.critical, true),
    });
    indicators.push({
      key: 'host-mem',
      label: `Memoria de ${host} en horas pico`,
      group: 'host',
      value: pctText(h.memPeak7d),
      tone: levelAbove(h.memPeak7d, T.hostMemPct),
      detail: 'Promedio en horas pico, últimos 7 días.',
      thresholds: 'Amarillo: 70 %. Rojo: 85 %.',
      trend: trendText(memSlope, 'puntos'),
      daysToLimit: daysToLimit(h.memPeak7d, memSlope, T.hostMemPct.critical, true),
    });
  }

  // 9. Monthly growth (full months only) with a 3-month projection.
  const currentMonth = input.now.toISOString().slice(0, 7);
  for (const g of input.growth) {
    const full = g.months.filter((m) => m.month < currentMonth).sort((a, b) => a.month.localeCompare(b.month)).slice(-3);
    const values = full.map((m) => m.value);
    const rates: number[] = [];
    for (let i = 1; i < values.length; i += 1) if (values[i - 1] > 0) rates.push(((values[i] - values[i - 1]) / values[i - 1]) * 100);
    const avgRate = rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null;
    const projection = projectMonths(values, 3);
    indicators.push({
      key: `growth-${g.metric}`,
      label: GROWTH_LABEL[g.metric],
      group: 'growth',
      value: values.length ? fmt(values[values.length - 1]) : 'Sin datos',
      tone: values.length < 2 ? 'idle' : levelAbove(avgRate, T.monthlyGrowthPct),
      detail: values.length
        ? `${full.map((m) => `${monthLabel(m.month)}: ${fmt(m.value)}`).join('. ')}.` +
          (projection.length ? ` Proyección a 3 meses: ${projection.map((p) => fmt(p)).join(', ')}.` : '')
        : 'Aún no hay meses completos calculados. El cálculo corre de noche.',
      thresholds: 'Informativo. Amarillo: crece más de 30 % al mes. Rojo: más de 60 % al mes.',
      trend: avgRate == null ? null : `${avgRate >= 0 ? 'Crece' : 'Baja'} ${fmt(Math.abs(avgRate), 1)} % al mes`,
      daysToLimit: null,
    });
  }

  return {
    generatedAt: input.now.toISOString(),
    tone: worstTone(indicators.filter((i) => i.group !== 'growth').map((i) => i.tone)),
    indicators,
  };
}

// ---------------------------------------------------------------------------
// Weekly report (Monday 07:00 COT)
// ---------------------------------------------------------------------------

/** Local date and time in Colombia (fixed UTC-5). */
export function cotParts(now: Date): { date: string; weekday: number; hour: number; minute: number } {
  const local = new Date(now.getTime() + COT_OFFSET_HOURS * 3_600_000);
  return {
    date: local.toISOString().slice(0, 10),
    weekday: local.getUTCDay(),
    hour: local.getUTCHours(),
    minute: local.getUTCMinutes(),
  };
}

/** Monday between 07:00 and 07:59 COT. The job sends once per date (key with the date). */
export function isWeeklyReportDue(now: Date): boolean {
  const p = cotParts(now);
  return p.weekday === 1 && p.hour === 7;
}

export function weeklyReportKey(now: Date): string {
  return `capacity-weekly-${cotParts(now).date}`;
}

const TONE_WORD: Record<CapacityTone, string> = { ok: 'verde', warning: 'amarillo', critical: 'rojo', idle: 'sin datos' };

export function weeklyReportWarning(report: CapacityReport, now: Date): EarlyWarning {
  const red = report.indicators.filter((i) => i.tone === 'critical');
  const yellow = report.indicators.filter((i) => i.tone === 'warning');
  const lines = report.indicators.map((i) => {
    const parts = [`${i.label}: ${i.value} (${TONE_WORD[i.tone]})`];
    if (i.trend) parts.push(i.trend.toLowerCase());
    if (i.daysToLimit != null) parts.push(`límite en ${fmt(i.daysToLimit)} día(s)`);
    return `- ${parts.join('; ')}.`;
  });
  const summary =
    red.length || yellow.length
      ? `${fmt(red.length)} indicador(es) en rojo y ${fmt(yellow.length)} en amarillo.`
      : 'Todos los indicadores están en verde.';
  return {
    key: weeklyReportKey(now),
    rule: 'capacity-weekly',
    severity: red.length ? 'critical' : 'warning',
    title: `Informe semanal de capacidad: ${summary}`,
    happening: lines.join('\n'),
    why: 'Resumen de cada lunes a las 7:00 con la tendencia de cada indicador y los días que faltan para su límite.',
    risk: red.length ? `En rojo: ${red.map((i) => i.label).join(', ')}.` : 'Sin riesgos inmediatos.',
    action: 'Abra Monitor del sistema, pestaña Capacidad, para ver el detalle.',
  };
}
