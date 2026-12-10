/**
 * Data source `my_requests`: open SynerLink requests where the VIEWER is the
 * requester or a responsible of the assigned process, in the viewer's companies.
 *
 * Row scoping never comes from the page: the user id and the company list are
 * bound from the Viewer (server session or the owner on save), and the page
 * params only choose the view, the role filter, the time window and a row cap.
 * Read with READ UNCOMMITTED (NOLOCK-equivalent), LOCK_TIMEOUT and TOP, like the
 * other read-only dashboards; created_at window of 1–24 months.
 */
import { z } from 'zod';
import type { SourceDataset, Viewer } from '../types';

/** Closed statuses (status_case): 2 Resuelto, 3 Cancelado, 6 En Borrador. Everything else is open. */
export const CLOSED_REQUEST_STATUSES = [2, 3, 6] as const;

export const myRequestsParams = z
  .object({
    view: z.enum(['list', 'by_process', 'by_month', 'by_status', 'by_company']).default('list'),
    role: z.enum(['any', 'requester', 'responsible']).default('any'),
    months: z.number().int().min(1).max(24).default(12),
    limit: z.number().int().min(1).max(200).default(50),
  })
  .strict();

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
