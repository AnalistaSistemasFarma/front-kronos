/**
 * EXPORT PO CLARIFICATION — database reads (2026-12-15). READ ONLY: writes nothing.
 * Areas keep filling their data in the workflow tasks; this module only gathers it.
 *
 * Tables: requests_general, process_category(_request_general), request_form_value,
 * process_form_field(_option), task_request_general, task_process_category, status_case.
 */
import { sql, withMssqlPool } from '../mssqlPool';
import { parseTableConfig, parseTableValue, type TableColumn } from '../requests-general/tableField';
import { formatCell, formatFieldValue } from '../workflow-doc/fields';
import {
  AREA_ORDER,
  CLARIFICATION_PROCESS_NAME,
  CLOSED_STATUSES,
  DEFAULT_AREA,
  HEADER_FIELDS,
  ITEM_COLUMN_KEY,
  PRODUCTS_FIELD,
  TASK_CANCELLED,
  TASK_RESOLVED,
  fieldArea,
  itemKey,
  taskArea,
} from './constants';

const MAX_REQUESTS = 500;

export type TaskState = 'done' | 'in_progress' | 'pending' | 'cancelled';

export interface TaskSummary {
  id: number;
  area: string;
  task: string;
  state: TaskState;
  statusText: string;
  assignee: string | null;
  resolvedAt: string | null;
}

export interface ClarificationRow {
  id: number;
  consecutive: string | null;
  subject: string;
  company: string;
  po: string;
  customer: string;
  country: string;
  incoterm: string;
  deliveryPlace: string;
  poDate: string;
  shipDate: string;
  createdAt: string | null;
  requester: string | null;
  status: string;
  statusCode?: number;
  open: boolean;
  /** Area of the first unfinished task (null = all finished). */
  currentArea: string | null;
  tasksDone: number;
  tasksTotal: number;
}

export interface GridColumn {
  key: string;
  label: string;
}

export interface GridSection {
  area: string;
  title: string;
  columns: GridColumn[];
}

export interface GridRow {
  /** Values of the product table (export team). */
  product: Record<string, string>;
  /** Per section (area · title): rows of that area that match the item. */
  sections: Record<string, Record<string, string>[]>;
}

export interface ClarificationDetail {
  row: ClarificationRow;
  /** Plain (non-table) fields grouped by area. */
  fields: { area: string; label: string; value: string }[];
  productColumns: GridColumn[];
  sections: GridSection[];
  grid: GridRow[];
  /** Area rows whose item is not in the order. */
  unmatched: { section: string; rows: Record<string, string>[] }[];
  tasks: TaskSummary[];
}

interface BaseRow {
  id: number;
  consecutive: string | null;
  subject_request: string | null;
  company: string | null;
  created_at: Date | null;
  requester: string | null;
  status: string | null;
  status_req: number;
}

interface ValueRow {
  id_request_general: number;
  id_form_field: number;
  field_label: string;
  field_type: string;
  config_json: string | null;
  value_text: string | null;
  option_label: string | null;
}

interface TaskRow {
  id_request_general: number;
  id: number;
  task: string;
  id_status: number;
  status_task: string | null;
  assigned: string | null;
  date_resolution: Date | null;
}

const FROM_PROCESS = `
  FROM requests_general rg
  INNER JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
  INNER JOIN process_category pc ON pc.id = pcrg.id_process_category
  LEFT JOIN company c ON c.id_company = rg.id_company
  LEFT JOIN [user] u ON u.id = rg.id_requester
  LEFT JOIN status_case sc ON sc.id_status_case = rg.status_req
  WHERE pc.process = @processName
`;

const SELECT_VALUES = `
  SELECT rfv.id_request_general, rfv.id_form_field, pff.field_label, pff.field_type, pff.config_json,
         rfv.value_text, opt.option_label
  FROM request_form_value rfv
  INNER JOIN process_form_field pff ON pff.id = rfv.id_form_field
  LEFT JOIN process_form_field_option opt ON opt.id = rfv.id_option
`;

const SELECT_TASKS = `
  SELECT trg.id_request_general, trg.id, tpc.task, trg.id_status, sct.status AS status_task,
         ua.name AS assigned, trg.date_resolution
  FROM task_request_general trg
  INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
  LEFT JOIN status_case sct ON sct.id_status_case = trg.id_status
  LEFT JOIN [user] ua ON ua.id = trg.id_assigned
`;

function iso(d: Date | null | undefined): string | null {
  return d ? new Date(d).toISOString() : null;
}

function text(v: ValueRow | undefined): string {
  return v ? formatFieldValue(v).text : '';
}

function summarizeTasks(tasks: TaskRow[]): TaskSummary[] {
  let inProgressSeen = false;
  return tasks.map((t) => {
    const finished = t.id_status === TASK_RESOLVED || t.id_status === TASK_CANCELLED;
    let state: TaskState;
    if (t.id_status === TASK_RESOLVED) state = 'done';
    else if (t.id_status === TASK_CANCELLED) state = 'cancelled';
    else state = inProgressSeen ? 'pending' : 'in_progress';
    if (!finished) inProgressSeen = true;
    return {
      id: t.id,
      area: taskArea(t.task),
      task: t.task,
      state,
      statusText: t.status_task ?? '',
      assignee: t.assigned,
      resolvedAt: iso(t.date_resolution),
    };
  });
}

function buildRow(base: BaseRow, values: ValueRow[], tasks: TaskSummary[]): ClarificationRow {
  const byLabel = new Map(values.map((v) => [v.field_label, v]));
  const current = tasks.find((t) => t.state === 'in_progress');
  return {
    id: base.id,
    consecutive: base.consecutive,
    subject: base.subject_request ?? '',
    company: base.company ?? '',
    po: text(byLabel.get(HEADER_FIELDS.po)),
    customer: text(byLabel.get(HEADER_FIELDS.customer)),
    country: text(byLabel.get(HEADER_FIELDS.country)),
    incoterm: text(byLabel.get(HEADER_FIELDS.incoterm)),
    deliveryPlace: text(byLabel.get(HEADER_FIELDS.deliveryPlace)),
    poDate: text(byLabel.get(HEADER_FIELDS.poDate)),
    shipDate: text(byLabel.get(HEADER_FIELDS.shipDate)),
    createdAt: iso(base.created_at),
    requester: base.requester,
    status: base.status ?? '',
    statusCode: Number(base.status_req),
    open: !CLOSED_STATUSES.has(base.status_req),
    currentArea: current?.area ?? null,
    tasksDone: tasks.filter((t) => t.state === 'done').length,
    tasksTotal: tasks.filter((t) => t.state !== 'cancelled').length,
  };
}

function groupByRequest<T extends { id_request_general: number }>(rows: T[]): Map<number, T[]> {
  const m = new Map<number, T[]>();
  for (const r of rows) {
    const id = Number(r.id_request_general);
    const list = m.get(id);
    if (list) list.push(r);
    else m.set(id, [r]);
  }
  return m;
}

/** Clarification list (latest 500) with header data and per-area progress. */
export async function listClarifications(): Promise<{ rows: ClarificationRow[]; truncated: boolean }> {
  return withMssqlPool(async (pool) => {
    const base = (
      await pool
        .request()
        .input('processName', sql.NVarChar, CLARIFICATION_PROCESS_NAME)
        .input('max', sql.Int, MAX_REQUESTS + 1)
        .query<BaseRow>(`
          SELECT DISTINCT TOP (@max) rg.id, rg.consecutive, rg.subject_request, c.company, rg.created_at,
                 u.name AS requester, sc.status, rg.status_req
          ${FROM_PROCESS}
          ORDER BY rg.id DESC`)
    ).recordset;
    const truncated = base.length > MAX_REQUESTS;
    const rows = base.slice(0, MAX_REQUESTS);
    if (rows.length === 0) return { rows: [], truncated: false };

    const ids = JSON.stringify(rows.map((r) => r.id));
    const labels = JSON.stringify(Object.values(HEADER_FIELDS));
    const values = (
      await pool
        .request()
        .input('ids', sql.NVarChar(sql.MAX), ids)
        .input('labels', sql.NVarChar(sql.MAX), labels)
        .query<ValueRow>(`${SELECT_VALUES}
          WHERE rfv.id_request_general IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids))
            AND pff.field_label IN (SELECT value FROM OPENJSON(@labels))`)
    ).recordset;
    const tasks = (
      await pool
        .request()
        .input('ids', sql.NVarChar(sql.MAX), ids)
        .query<TaskRow>(`${SELECT_TASKS}
          WHERE trg.id_request_general IN (SELECT CAST(value AS INT) FROM OPENJSON(@ids))
          ORDER BY trg.id_request_general, trg.id`)
    ).recordset;

    const valuesBy = groupByRequest(values);
    const tasksBy = groupByRequest(tasks);
    return {
      rows: rows.map((b) => buildRow(b, valuesBy.get(b.id) ?? [], summarizeTasks(tasksBy.get(b.id) ?? []))),
      truncated,
    };
  });
}

function cells(columns: TableColumn[], row: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of columns) out[c.key] = formatCell(c, row[c.key]);
  return out;
}

/** Detail of one clarification: header, single grid by item and tasks. null = not this workflow. */
export async function getClarification(id: number): Promise<ClarificationDetail | null> {
  return withMssqlPool(async (pool) => {
    const base = (
      await pool
        .request()
        .input('processName', sql.NVarChar, CLARIFICATION_PROCESS_NAME)
        .input('id', sql.Int, id)
        .query<BaseRow>(`
          SELECT TOP 1 rg.id, rg.consecutive, rg.subject_request, c.company, rg.created_at,
                 u.name AS requester, sc.status, rg.status_req
          ${FROM_PROCESS} AND rg.id = @id`)
    ).recordset[0];
    if (!base) return null;

    const values = (
      await pool.request().input('id', sql.Int, id).query<ValueRow>(`${SELECT_VALUES}
        WHERE rfv.id_request_general = @id
        ORDER BY pff.display_order, pff.id`)
    ).recordset;
    const tasks = summarizeTasks(
      (
        await pool.request().input('id', sql.Int, id).query<TaskRow>(`${SELECT_TASKS}
          WHERE trg.id_request_general = @id
          ORDER BY trg.id`)
      ).recordset
    );

    const row = buildRow(base, values, tasks);
    const headerLabels = new Set<string>(Object.values(HEADER_FIELDS));

    // Product table = grid rows.
    const products = values.find((v) => v.field_label === PRODUCTS_FIELD && v.field_type === 'table');
    const productCols = parseTableConfig(products?.config_json).columns;
    const productRows = parseTableValue(products?.value_text).rows;
    const grid: GridRow[] = productRows.map((r) => ({ product: cells(productCols, r), sections: {} }));
    const index = new Map<string, number>();
    productRows.forEach((r, i) => {
      const k = itemKey(r[ITEM_COLUMN_KEY]);
      if (k && !index.has(k)) index.set(k, i);
    });

    const sections: GridSection[] = [];
    const unmatched: ClarificationDetail['unmatched'] = [];
    const fields: ClarificationDetail['fields'] = [];

    for (const v of values) {
      if (v === products || headerLabels.has(v.field_label)) continue;
      const parsed = fieldArea(v.field_label);
      const area = parsed.area ?? DEFAULT_AREA;
      if (v.field_type !== 'table') {
        const value = text(v);
        if (value) fields.push({ area, label: parsed.title, value });
        continue;
      }
      const cols = parseTableConfig(v.config_json).columns;
      const key = `${area} · ${parsed.title}`;
      // The item column is already shown in the product part: not repeated.
      sections.push({
        area,
        title: parsed.title,
        columns: cols.filter((c) => c.key !== ITEM_COLUMN_KEY).map((c) => ({ key: c.key, label: c.label })),
      });
      const loose: Record<string, string>[] = [];
      for (const r of parseTableValue(v.value_text).rows) {
        const i = index.get(itemKey(r[ITEM_COLUMN_KEY]));
        if (i === undefined) loose.push(cells(cols, r));
        else (grid[i].sections[key] ??= []).push(cells(cols, r));
      }
      if (loose.length) unmatched.push({ section: key, rows: loose });
    }

    const order = (a: string) => {
      const i = (AREA_ORDER as readonly string[]).indexOf(a);
      return i < 0 ? AREA_ORDER.length : i;
    };
    sections.sort((a, b) => order(a.area) - order(b.area));
    fields.sort((a, b) => order(a.area) - order(b.area));

    return {
      row,
      fields,
      productColumns: productCols.map((c) => ({ key: c.key, label: c.label })),
      sections,
      grid,
      unmatched,
      tasks,
    };
  });
}
