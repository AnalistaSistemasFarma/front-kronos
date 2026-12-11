/**
 * Data source `my_requests`: open SynerLink requests where the VIEWER is the
 * requester or a responsible of the assigned process, in the viewer's companies.
 *
 * Row scoping never comes from the page: the user id and the company list are
 * bound from the Viewer (server session or the owner on save), and the page
 * params only choose the view, the role filter, the time window and a row cap.
 * Read with READ UNCOMMITTED (NOLOCK-equivalent), LOCK_TIMEOUT and TOP, like the
 * other read-only dashboards; created_at window of 1–24 months.
 *
 * ANS (SLA): `sla_status` and `days_to_due` come from `classifyDue` in
 * lib/requests-general/sla.ts, the same clock, SLA configuration and pauses as the
 * badge of the request lists ("Vence en 3 d").
 */
import { z } from 'zod';
import {
  bogotaWallNow,
  classifyDue,
  DUE_BUCKET_LABEL,
  DUE_BUCKETS,
  SLA_CONFIG_SELECT_SQL,
  SLA_RUNNING_STATUSES,
  type DueBucket,
  type SlaPause,
} from '../../requests-general/sla';
import type { DimensionFilter, FactRow, SourceModel } from '../model';
import { timeParamsShape } from '../time-intelligence';
import { analyticsParamsShape } from '../analytics';
import { weekLabel } from '../week';
import type { SourceDataset, Viewer } from '../types';

/** Closed statuses (status_case): 2 Resuelto, 3 Cancelado, 6 En Borrador. Everything else is open. */
export const CLOSED_REQUEST_STATUSES = [2, 3, 6] as const;

export const MY_REQUESTS_DIMENSION_KEYS = ['company', 'process', 'status', 'sla_status', 'month', 'week', 'date', 'request'] as const;
export const MY_REQUESTS_MEASURE_KEYS = ['requests', 'age_days', 'days_to_due'] as const;
export const MY_REQUESTS_HIERARCHY_KEYS = ['process', 'sla'] as const;
const AGG = ['sum', 'avg', 'count', 'min', 'max'] as const;

/** Values of `sla_status`, in display order (Spanish labels, as the viewer sees them). */
export const SLA_STATUS_ORDER: readonly string[] = DUE_BUCKETS.map((b) => DUE_BUCKET_LABEL[b]);

/** `sla` block param: one bucket code or several joined with "," (e.g. "due_today,due_soon"). */
/** Literal on purpose (no dynamic RegExp); a test checks it lists exactly DUE_BUCKETS. */
export const SLA_PARAM = /^(overdue|due_today|due_soon|on_time|paused|no_sla)(,(overdue|due_today|due_soon|on_time|paused|no_sla)){0,5}$/;

/** Fixed filter of a block from its `sla` param (bucket codes -> the labels stored in the facts). */
export function slaBlockFilters(params: Record<string, unknown>): DimensionFilter[] {
  if (typeof params.sla !== 'string' || !SLA_PARAM.test(params.sla)) return [];
  const values = [...new Set(params.sla.split(',') as DueBucket[])].map((b) => DUE_BUCKET_LABEL[b]);
  return [{ dimension: 'sla_status', values }];
}

export const myRequestsParams = z
  .object({
    view: z.enum(['list', 'by_process', 'by_month', 'by_status', 'by_company']).default('list'),
    role: z.enum(['any', 'requester', 'responsible']).default('any'),
    months: z.number().int().min(1).max(24).default(12),
    limit: z.number().int().min(1).max(200).default(50),
    // Interactive model (pages-2): any of these keys turns the block into a model block.
    groupBy: z.enum(MY_REQUESTS_DIMENSION_KEYS).optional(),
    measure: z.enum(MY_REQUESTS_MEASURE_KEYS).optional(),
    agg: z.enum(AGG).optional(),
    drill: z.enum(MY_REQUESTS_HIERARCHY_KEYS).optional(),
    sparkline: z.boolean().optional(),
    rows: z.enum(MY_REQUESTS_DIMENSION_KEYS).optional(),
    columns: z.enum(MY_REQUESTS_DIMENSION_KEYS).optional(),
    values: z.enum(MY_REQUESTS_MEASURE_KEYS).optional(),
    // ANS: fixed bucket filter of the block, second dimension of a chart (stacked), sort by the measure.
    sla: z.string().max(80).regex(SLA_PARAM).optional(),
    series: z.enum(MY_REQUESTS_DIMENSION_KEYS).optional(),
    sort: z.enum(['asc', 'desc']).optional(),
    ...timeParamsShape,
    ...analyticsParamsShape,
  })
  .strict();

/** Interactive model of my_requests: facts are the viewer's open requests (one row per request). */
export const MY_REQUESTS_MODEL: SourceModel = {
  dimensions: [
    { key: 'company', label: 'Empresa', filterable: true, groupable: true, kind: 'text' },
    { key: 'process', label: 'Proceso', filterable: true, groupable: true, kind: 'text' },
    { key: 'status', label: 'Estado', filterable: true, groupable: true, kind: 'text' },
    { key: 'sla_status', label: 'ANS', filterable: true, groupable: true, kind: 'text', order: SLA_STATUS_ORDER },
    { key: 'month', label: 'Mes', filterable: true, groupable: true, kind: 'month' },
    // ISO week (Monday start) of the creation date, Bogotá calendar: "Sem 49 · 30 nov".
    { key: 'week', label: 'Semana', filterable: true, groupable: true, kind: 'week' },
    { key: 'date', label: 'Fecha', filterable: false, groupable: true, kind: 'date' },
    { key: 'request', label: 'Solicitud', filterable: false, groupable: true, kind: 'text' },
  ],
  measures: [
    { key: 'requests', label: 'Solicitudes', aggregations: ['count'], defaultAggregation: 'count', format: 'count', distinctOf: 'doc' },
    { key: 'age_days', label: 'Días abierta', aggregations: ['avg', 'min', 'max', 'sum'], defaultAggregation: 'avg', format: 'number' },
    { key: 'days_to_due', label: 'Días para vencer', aggregations: ['min', 'avg', 'max'], defaultAggregation: 'min', format: 'number' },
  ],
  hierarchies: [
    { key: 'process', label: 'Empresa › proceso › estado › solicitud', levels: ['company', 'process', 'status', 'request'] },
    { key: 'sla', label: 'ANS › proceso › solicitud', levels: ['sla_status', 'process', 'request'] },
  ],
  dateDimension: 'date',
  maxMonths: 24,
  maxLineMonths: 24,
  maxFacts: 5000,
};

export type MyRequestsParams = z.infer<typeof myRequestsParams>;

export interface SqlInput {
  name: string;
  type: 'nvarchar' | 'int';
  value: string | number;
}

export interface SqlQuery {
  text: string;
  inputs: SqlInput[];
}

const READ_PREAMBLE = 'SET NOCOUNT ON; SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; SET LOCK_TIMEOUT 3000;';

const RESPONSIBLE_EXISTS = `EXISTS (
      SELECT 1 FROM process_category_request_general pcrg2
      INNER JOIN user_process_category_request_general upcrg ON upcrg.id_process_category = pcrg2.id_process_category
      WHERE pcrg2.id_request_general = rg.id AND upcrg.id_user = @viewer_id)`;

/** FROM + WHERE shared by every view. Values are always parameters. */
function scopedFrom(viewer: Viewer, params: MyRequestsParams): { sql: string; inputs: SqlInput[] } {
  const companies = [...new Set(viewer.companyIds.filter((c) => Number.isInteger(c) && c > 0))].slice(0, 50);
  if (companies.length === 0) throw new Error('viewer without companies');
  const inputs: SqlInput[] = [
    { name: 'viewer_id', type: 'nvarchar', value: viewer.userId },
    { name: 'months', type: 'int', value: params.months },
    ...companies.map((c, i) => ({ name: `company_${i}`, type: 'int' as const, value: c })),
  ];
  const roleFilter =
    params.role === 'requester'
      ? 'rg.id_requester = @viewer_id'
      : params.role === 'responsible'
        ? RESPONSIBLE_EXISTS
        : `(rg.id_requester = @viewer_id OR ${RESPONSIBLE_EXISTS})`;
  const sql = `
    FROM requests_general rg
    INNER JOIN company c ON c.id_company = rg.id_company
    LEFT JOIN status_case sc ON sc.id_status_case = rg.status_req
    LEFT JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
    LEFT JOIN process_category pc ON pc.id = pcrg.id_process_category
    WHERE rg.id_company IN (${companies.map((_, i) => `@company_${i}`).join(', ')})
      AND rg.status_req NOT IN (${CLOSED_REQUEST_STATUSES.join(', ')})
      AND rg.created_at >= DATEADD(month, -@months, GETDATE())
      AND ${roleFilter}`;
  return { sql, inputs };
}

const GROUP_EXPRESSIONS: Record<Exclude<MyRequestsParams['view'], 'list'>, string> = {
  by_process: "ISNULL(LTRIM(RTRIM(pc.process)), 'Sin proceso')",
  by_month: 'CONVERT(CHAR(7), rg.created_at, 126)',
  by_status: "ISNULL(LTRIM(RTRIM(sc.status)), 'Sin estado')",
  by_company: 'LTRIM(RTRIM(c.company))',
};

/** Builds the read-only queries of one view: rows + total. Pure (tested in __tests__). */
export function buildMyRequestsQueries(viewer: Viewer, params: MyRequestsParams, maxRows: number): { rows: SqlQuery; total: SqlQuery } {
  const { sql: from, inputs } = scopedFrom(viewer, params);
  const top = Math.max(1, Math.min(params.limit, maxRows));
  const total: SqlQuery = { text: `${READ_PREAMBLE} SELECT COUNT(*) AS total ${from};`, inputs };
  if (params.view === 'list') {
    return {
      rows: {
        text: `${READ_PREAMBLE}
    SELECT TOP (${top + 1}) rg.id, LTRIM(RTRIM(rg.subject_request)) AS subject, LTRIM(RTRIM(pc.process)) AS process,
      STUFF((SELECT ', ' + LTRIM(RTRIM(ru.name))
        FROM user_process_category_request_general upcrg3
        INNER JOIN [user] ru ON ru.id = upcrg3.id_user
        WHERE upcrg3.id_process_category = pcrg.id_process_category
        FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 2, '') AS responsible,
      LTRIM(RTRIM(c.company)) AS company, LTRIM(RTRIM(sc.status)) AS status, rg.created_at,
      DATEDIFF(day, rg.created_at, GETDATE()) AS age_days
    ${from}
    ORDER BY rg.created_at DESC;`,
        inputs,
      },
      total,
    };
  }
  const expr = GROUP_EXPRESSIONS[params.view];
  return {
    rows: {
      text: `${READ_PREAMBLE}
    SELECT TOP (${Math.min(top, 60) + 1}) ${expr} AS [group], COUNT(*) AS [count]
    ${from}
    GROUP BY ${expr}
    ORDER BY ${params.view === 'by_month' ? `${expr} ASC` : 'COUNT(*) DESC'};`,
      inputs,
    },
    total,
  };
}

/** Facts query: one row per open request of the viewer (same scope as the views). */
export function buildMyRequestsFactsQuery(viewer: Viewer, params: Pick<MyRequestsParams, 'role' | 'months'>, maxFacts: number): SqlQuery {
  const { sql: from, inputs } = scopedFrom(viewer, { ...myRequestsParams.parse({}), role: params.role, months: params.months });
  return {
    text: `${READ_PREAMBLE}
    SELECT TOP (${Math.max(1, Math.floor(maxFacts)) + 1}) rg.id, LTRIM(RTRIM(rg.subject_request)) AS subject,
      ISNULL(LTRIM(RTRIM(pc.process)), 'Sin proceso') AS process, LTRIM(RTRIM(c.company)) AS company,
      ISNULL(LTRIM(RTRIM(sc.status)), 'Sin estado') AS status, rg.created_at, DATEDIFF(day, rg.created_at, GETDATE()) AS age_days,
      rg.status_req, ${SLA_CONFIG_SELECT_SQL},
      (SELECT sp.paused_at, sp.resumed_at FROM request_sla_pause sp WHERE sp.id_request_general = rg.id FOR JSON PATH) AS sla_pauses
    ${from}
    ORDER BY rg.created_at DESC;`,
    inputs,
  };
}

/** FOR JSON timestamps carry no zone: they are Bogotá wall clock, read into UTC fields like the driver does. */
function wallClock(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (typeof value !== 'string' || !value) return null;
  const d = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parsePauses(raw: unknown): SlaPause[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const list = JSON.parse(raw) as Array<{ paused_at?: string; resumed_at?: string | null }>;
    return list.flatMap((p) => {
      const pausedAt = wallClock(p.paused_at);
      return pausedAt ? [{ pausedAt, resumedAt: wallClock(p.resumed_at ?? null) }] : [];
    });
  } catch {
    return [];
  }
}

const RUNNING = new Set<number>(SLA_RUNNING_STATUSES);

/** ANS of one facts row (same rule as the request lists). `now` = real instant; the clock runs in Bogotá. */
export function slaOfRow(r: Record<string, unknown>, now: Date): { sla_status: string; days_to_due: number | null } {
  const createdAt = wallClock(r.created_at);
  const cfg = { value: r.sla_value as number | null, unit: r.sla_unit as string | null, warnPct: r.sla_warn_pct as number | null };
  if (!createdAt) return { sla_status: DUE_BUCKET_LABEL.no_sla, days_to_due: null };
  const due = classifyDue(createdAt, cfg, bogotaWallNow(now), { running: RUNNING.has(Number(r.status_req)), pauses: parsePauses(r.sla_pauses) });
  return { sla_status: DUE_BUCKET_LABEL[due.bucket], days_to_due: due.daysToDue };
}

/** SQL rows -> facts (pure). A request linked to several processes counts once (distinct doc). */
export function toMyRequestsFacts(rows: Array<Record<string, unknown>>, now: Date = new Date()): FactRow[] {
  return rows.map((r) => {
    const date = dateOnly(r.created_at);
    const subject = r.subject == null ? '' : String(r.subject).slice(0, 60);
    return {
      ...slaOfRow(r, now),
      company: r.company == null ? null : String(r.company),
      process: r.process == null ? null : String(r.process),
      status: r.status == null ? null : String(r.status),
      month: date ? date.slice(0, 7) : null,
      week: weekLabel(date),
      date,
      request: `#${Number(r.id)} ${subject}`.trim(),
      doc: String(r.id),
      age_days: r.age_days == null ? null : Number(r.age_days),
    };
  });
}

const LIST_COLUMNS = [
  { key: 'id', label: 'N.º' },
  { key: 'subject', label: 'Asunto' },
  { key: 'process', label: 'Proceso' },
  { key: 'responsible', label: 'Responsable' },
  { key: 'company', label: 'Empresa' },
  { key: 'status', label: 'Estado' },
  { key: 'created_at', label: 'Creada' },
  { key: 'age_days', label: 'Días', numeric: true },
];

const GROUP_LABELS: Record<string, string> = {
  by_process: 'Proceso',
  by_month: 'Mes',
  by_status: 'Estado',
  by_company: 'Empresa',
};

function dateOnly(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'string') return value.slice(0, 10);
  return null;
}

/** Turns the SQL rows into a dataset (pure). */
export function toMyRequestsDataset(
  params: MyRequestsParams,
  rawRows: Array<Record<string, unknown>>,
  total: number,
  maxRows: number
): SourceDataset {
  const cap = params.view === 'list' ? Math.min(params.limit, maxRows) : Math.min(params.limit, maxRows, 60);
  const truncated = rawRows.length > cap;
  const rows = rawRows.slice(0, cap);
  if (params.view === 'list') {
    return {
      columns: LIST_COLUMNS,
      rows: rows.map((r) => ({
        id: Number(r.id),
        subject: r.subject == null ? null : String(r.subject),
        process: r.process == null ? null : String(r.process),
        responsible: r.responsible == null ? null : String(r.responsible),
        company: r.company == null ? null : String(r.company),
        status: r.status == null ? null : String(r.status),
        created_at: dateOnly(r.created_at),
        age_days: r.age_days == null ? null : Number(r.age_days),
      })),
      summary: { label: 'Solicitudes abiertas', value: total, format: 'count' },
      truncated,
    };
  }
  return {
    columns: [
      { key: 'group', label: GROUP_LABELS[params.view] ?? 'Grupo' },
      { key: 'count', label: 'Solicitudes', numeric: true },
    ],
    rows: rows.map((r) => ({ group: r.group == null ? '—' : String(r.group), count: Number(r.count ?? 0) })),
    summary: { label: 'Solicitudes abiertas', value: total, format: 'count' },
    truncated,
  };
}
