/**
 * Code registry of the data source resolvers. A source is usable only when it
 * is BOTH here (code) and active in the data_source catalog (database), and the
 * viewer matches a data_source_access rule. Adding a source is a security
 * decision: write its resolver with the viewer row filter, add it to the
 * catalog script and cover it with tests (anti-IDOR, sensitive columns).
 *
 * Pure: the database and SAP access arrive through SourceRuntime, so tests can
 * use fakes.
 */
import type { ZodTypeAny } from 'zod';
import { layeredRegistry } from '../../data-catalog/registry-layer';
import type { SourceParams, SourceView } from '../definition';
import { checkTimeParams, TIME_PARAMS_HELP } from '../time-intelligence';
import { ANALYTICS_PARAMS_HELP, checkAnalyticsParams } from '../analytics';
import { aggregate, effectiveModel, type DimensionFilter, type FactRow, type SourceModel } from '../model';
import type { SliceCompany } from '../loading/slices';
import { SourceAccessError, SourceUserError, type CatalogEntry, type SourceDataset, type Viewer } from '../types';
import {
  buildMyRequestsFactsQuery,
  buildMyRequestsQueries,
  MY_REQUESTS_MODEL,
  myRequestsParams,
  slaBlockFilters,
  toMyRequestsDataset,
  toMyRequestsFacts,
  type SqlQuery,
} from './my-requests';
import { olpSalesParams, salesPeopleMap, salesWindow, type SalesPerson } from './olp-sales-summary';
import { buildOlpFacts, OLP_SALES_MODEL, olpFactPaths, type SapSalesDocumentFull } from './olp-sales-model';

export interface SourceRuntime {
  /** Read-only SQL against KRONOSDB (parameterized). */
  query(q: SqlQuery): Promise<Array<Record<string, unknown>>>;
  /** Read-only Service Layer GET of a company, following pages up to `cap` rows. */
  sapGetAll<T>(companyId: number, path: string, cap: number): Promise<T[]>;
  /** Companies with SAP, to load a source company by company (../loading/slices.ts). */
  sapCompanies?(): Promise<SliceCompany[]>;
  /** Facts shared with the other blocks of the page (static views); absent = the source loads its own. */
  sharedFacts?(req: FactRequest): Promise<FactSet>;
  /** Feature flag for SAP-backed sources (MY_DASHBOARDS_SAP_SOURCES=off turns them off). */
  sapEnabled: boolean;
}

export interface SourceDefinition {
  key: string;
  paramsSchema: ZodTypeAny;
  /** One-line parameter help for agents (dashboard_sources_list). */
  paramsHelp: string;
  /** Views that make sense for this source. */
  views: Array<'table' | 'chart' | 'stat' | 'pivot' | 'insights'>;
  run(viewer: Viewer, params: unknown, entry: CatalogEntry, rt: SourceRuntime): Promise<SourceDataset>;
  /** Interactive model (dimensions, measures, hierarchies). */
  model?: SourceModel;
  /** true when a block with these params uses the model (filters, cross-filter, drill, pivot). */
  isModelBlock?(params: SourceParams, view: SourceView): boolean;
  /**
   * Loads the viewer-scoped facts of a window. Access is checked by the caller
   * (catalog + data_source_access) and again here (defense in depth).
   */
  loadFacts?(viewer: Viewer, req: FactRequest, entry: CatalogEntry, rt: SourceRuntime): Promise<FactSet>;
  /**
   * Companies whose facts THIS viewer may read, when each one can be loaded (and stored) on its own
   * and its facts depend only on the company, the window and the readable fields. Absent or null =
   * the source is loaded whole, for each person.
   */
  companySlices?(viewer: Viewer, entry: CatalogEntry, rt: SourceRuntime): Promise<SliceCompany[] | null>;
  /** true when the facts of a short window are the facts of a longer one filtered by `date`. */
  windowByDate?: boolean;
  /** Facts a static (non-model) block needs, so it can share them with the other blocks. */
  staticRequest?(params: SourceParams, entry: CatalogEntry): FactRequest;
  /** Fixed filters a block sets through its params (e.g. my_requests {sla: "overdue"}); always applied. */
  blockFilters?(params: SourceParams): DimensionFilter[];
}

export interface FactRequest {
  window: { from: string; to: string };
  /** Line-level facts (product, units). */
  lines: boolean;
  /** my_requests: role filter of the block. */
  role?: 'any' | 'requester' | 'responsible';
}

export interface FactSet {
  facts: FactRow[];
  /** true when the source cap cut the facts. */
  truncated: boolean;
  companyId: number | null;
  /** Stored sources: when the data was read from its origin (ms). Default: the load time. */
  refreshedAt?: number;
}

const MODEL_PARAM_KEYS = ['groupBy', 'measure', 'agg', 'drill', 'sparkline', 'rows', 'columns', 'values', 'sla', 'series', 'sort', 'compare', 'calc', 'measures', 'top'];

function monthsBack(from: string, today: Date = new Date()): number {
  const [y, m] = from.split('-').map(Number);
  return (today.getUTCFullYear() - y) * 12 + (today.getUTCMonth() + 1 - m) + 1;
}

const myRequests: SourceDefinition = {
  key: 'my_requests',
  paramsSchema: myRequestsParams,
  paramsHelp:
    `view: "list" | "by_process" | "by_month" | "by_status" | "by_company" (default "list"); role: "any" | "requester" | "responsible"; months: 1–24 (default 12); limit: 1–200 (default 50). Interactive (filters, cross-filter, drill, pivot): groupBy: "company" | "process" | "status" | "sla_status" | "month" | "week" | "date" | "request"; measure: "requests" (count) | "age_days" (avg/min/max/sum) | "days_to_due" (min/avg/max; negative = overdue); agg; drill: "process" (company > process > status > request) | "sla" (sla_status > process > request); sparkline: true; PivotTable {rows, columns, values, agg}. ANS (same rule as the request lists): sla_status values in order "Vencida", "Vence hoy", "Vence en ≤3 días", "A tiempo", "ANS en pausa", "Sin ANS"; sla: fixed block filter by bucket code "overdue" | "due_today" | "due_soon" | "on_time" | "paused" | "no_sla", several joined with "," (e.g. "due_today,due_soon"); series: second dimension of a chart (use type "stacked" or "stackedH", e.g. {groupBy: "process", series: "sla_status"}; with type "heatmap" groupBy is the rows and series the columns, e.g. {groupBy: "process", series: "week"}); week = ISO week (Monday start) of the creation date, labels "Sem 49 · 30 nov" in chronological order; sort: "asc" | "desc" by the measure (e.g. table {groupBy: "request", measure: "days_to_due", sort: "asc"}). Filterable: company, process, status, sla_status, month, week; DateRange("date"). ${TIME_PARAMS_HELP} ${ANALYTICS_PARAMS_HELP}`,
  views: ['table', 'chart', 'stat', 'pivot', 'insights'],
  async run(viewer, rawParams, entry, rt) {
    const params = myRequestsParams.parse(rawParams);
    const queries = buildMyRequestsQueries(viewer, params, entry.maxRows);
    const [rows, totalRows] = await Promise.all([rt.query(queries.rows), rt.query(queries.total)]);
    return toMyRequestsDataset(params, rows, Number(totalRows[0]?.total ?? 0), entry.maxRows);
  },
  model: MY_REQUESTS_MODEL,
  isModelBlock(params, view) {
    return view === 'pivot' || view === 'insights' || MODEL_PARAM_KEYS.some((k) => params[k] !== undefined);
  },
  blockFilters: slaBlockFilters,
  async loadFacts(viewer, req, _entry, rt) {
    const months = Math.max(1, Math.min(MY_REQUESTS_MODEL.maxMonths, monthsBack(req.window.from)));
    const cap = MY_REQUESTS_MODEL.maxFacts;
    const rows = await rt.query(buildMyRequestsFactsQuery(viewer, { role: req.role ?? 'any', months }, cap));
    return { facts: toMyRequestsFacts(rows.slice(0, cap)), truncated: rows.length > cap, companyId: null };
  },
};

const olpSalesSummary: SourceDefinition = {
  key: 'olp_sales_summary',
  paramsSchema: olpSalesParams,
  paramsHelp:
    `groupBy: "company" | "zone" | "department" | "city" | "salesperson" | "customer" | "invoice" | "product" | "month" | "date" (default "month"); measure: "net_sales" (sum/avg/min/max/count) | "invoices" (count) | "units" (sum/avg/min/max); agg; months: 1–12 (default 6; product or units at most 3); limit: 1–200 top rows (default 15); drill: "sales" (company › zone › salesperson › customer › document) | "geo" (zone › department › city › customer); sparkline: true; PivotTable {rows, columns, values, agg}. Filterable: company, zone, department, city, salesperson, customer, product, month; DateRange("date"). ${TIME_PARAMS_HELP} ${ANALYTICS_PARAMS_HELP}`,
  views: ['table', 'chart', 'stat', 'pivot', 'insights'],
  /** Static (non-interactive) resolution: same facts and engine as the interactive view. */
  async run(viewer, rawParams, entry, rt) {
    const params = olpSalesParams.parse(rawParams);
    const lines = params.groupBy === 'product';
    const set = await olpSalesSummary.loadFacts!(viewer, { window: salesWindow(params.months), lines }, entry, rt);
    const model = effectiveModel(OLP_SALES_MODEL, [...entry.allowedColumns, 'net_sales', 'invoices', params.groupBy]);
    const result = aggregate(model, set.facts, {
      groupBy: [params.groupBy],
      measures: [
        { key: 'net_sales', agg: 'sum' },
        { key: 'invoices', agg: 'count' },
      ],
      filters: [],
      dateRange: null,
      limit: params.groupBy === 'month' ? 60 : params.limit,
    });
    const label = OLP_SALES_MODEL.dimensions.find((d) => d.key === params.groupBy)?.label ?? 'Grupo';
    return {
      columns: [
        { key: 'group', label },
        { key: 'net_sales', label: 'Venta neta (sin IVA)', numeric: true },
        { key: 'documents', label: 'Documentos', numeric: true },
      ],
      rows: result.rows.map((r) => ({ group: r.keys[0], net_sales: Math.round(r.values[0]), documents: r.values[1] })),
      summary: { label: 'Venta neta (sin IVA)', value: Math.round(result.totals[0] ?? 0), format: 'money' },
      truncated: set.truncated || result.hiddenRows > 0,
      companyId: set.companyId,
    };
  },
  model: OLP_SALES_MODEL,
  isModelBlock() {
    return true;
  },
  windowByDate: true,
  async companySlices(viewer, entry, rt) {
    if (!rt.sapCompanies) return null;
    if (entry.companyId === null || !viewer.companyIds.includes(entry.companyId)) {
      throw new SourceAccessError('viewer does not belong to the company of the source');
    }
    return (await rt.sapCompanies()).filter((c) => c.id === entry.companyId);
  },
  async loadFacts(viewer, req, entry, rt) {
    if (entry.companyId === null || !viewer.companyIds.includes(entry.companyId)) {
      throw new SourceAccessError('viewer does not belong to the company of the source');
    }
    if (!rt.sapEnabled) throw new SourceUserError('Las fuentes de SAP están apagadas en este ambiente.', 503);
    const paths = olpFactPaths(req.window, req.lines);
    const cap = req.lines ? 5000 : OLP_SALES_MODEL.maxFacts;
    const [invoices, creditNotes, people] = await Promise.all([
      rt.sapGetAll<SapSalesDocumentFull>(entry.companyId, paths.invoices, cap),
      rt.sapGetAll<SapSalesDocumentFull>(entry.companyId, paths.creditNotes, cap),
      rt.sapGetAll<SalesPerson>(entry.companyId, 'SalesPersons?$select=SalesEmployeeCode,SalesEmployeeName', 2000),
    ]);
    return {
      facts: buildOlpFacts(invoices, creditNotes, salesPeopleMap(people), req.lines),
      truncated: invoices.length >= cap || creditNotes.length >= cap,
      companyId: entry.companyId,
    };
  },
};

/** Sources written in code (reviewed in a PR). */
export const CODE_SOURCE_REGISTRY: ReadonlyMap<string, SourceDefinition> = new Map(
  [myRequests, olpSalesSummary].map((s) => [s.key, s])
);

/**
 * Every source the engine may serve: the code sources plus the catalog sources an administrator
 * configured in "Catálogo de datos" (lib/data-catalog). A catalog source with the key of a code
 * source replaces it only when its override_code flag is on.
 */
export const SOURCE_REGISTRY: ReadonlyMap<string, SourceDefinition> = layeredRegistry(CODE_SOURCE_REGISTRY);

/** Error text when the params of a source are invalid, or null (used on save and on render). */
export function checkSourceParams(sourceKey: string, params: SourceParams, view?: SourceView): string | null {
  const def = SOURCE_REGISTRY.get(sourceKey);
  if (!def) return 'unknown data source';
  const parsed = def.paramsSchema.safeParse(params);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return `invalid parameters${issue ? ` (${issue.path.join('.') || 'params'}: ${issue.message})` : ''}`;
  }
  if (view === 'pivot') {
    if (!def.model) return 'this source has no pivot model';
    if (typeof params.rows !== 'string' || typeof params.values !== 'string') return 'PivotTable needs {rows, values}';
    if (params.columns !== undefined && params.columns === params.rows) return 'pivot rows and columns must differ';
  }
  if (params.series !== undefined) {
    if (view !== undefined && view !== 'chart') return 'series only applies to SourceChart';
    if (params.series === params.groupBy || params.drill !== undefined) return 'series needs a groupBy dimension different from it (no drill)';
  }
  const timeError = checkTimeParams(def.model, params, view);
  if (timeError) return timeError;
  const analyticsError = checkAnalyticsParams(def.model, params, view);
  if (analyticsError) return analyticsError;
  if (params.agg !== undefined && def.model) {
    const measureKey = String(params.values ?? params.measure ?? '');
    const measure = def.model.measures.find((m) => m.key === measureKey);
    if (!measure) return 'agg needs a measure';
    if (!measure.aggregations.includes(params.agg as never)) return `aggregation not allowed for ${measure.key}`;
  }
  return null;
}

/** Validates a Slicer / DateRange against the models of the page sources. */
export function checkPageFilter(filter: { filter: 'values' | 'date'; dimension: string; source?: string }, pageSourceKeys: readonly string[]): string | null {
  const keys = filter.source ? [filter.source] : pageSourceKeys;
  const models = keys.map((k) => SOURCE_REGISTRY.get(k)?.model).filter((m): m is SourceModel => Boolean(m));
  if (filter.filter === 'date') {
    return models.some((m) => m.dateDimension === filter.dimension) ? null : 'no source on the page has this date dimension';
  }
  return models.some((m) => m.dimensions.some((d) => d.key === filter.dimension && d.filterable))
    ? null
    : 'no source on the page declares this filterable dimension';
}
