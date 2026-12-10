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
import type { SourceParams } from '../definition';
import { SourceAccessError, SourceUserError, type CatalogEntry, type SourceDataset, type Viewer } from '../types';
import { buildMyRequestsQueries, myRequestsParams, toMyRequestsDataset, type SqlQuery } from './my-requests';
import {
  aggregateOlpSales,
  olpSalesParams,
  salesPaths,
  salesWindow,
  type SalesPerson,
  type SapSalesDocument,
} from './olp-sales-summary';

export interface SourceRuntime {
  /** Read-only SQL against KRONOSDB (parameterized). */
  query(q: SqlQuery): Promise<Array<Record<string, unknown>>>;
  /** Read-only Service Layer GET of a company, following pages up to `cap` rows. */
  sapGetAll<T>(companyId: number, path: string, cap: number): Promise<T[]>;
  /** Feature flag for SAP-backed sources (MY_DASHBOARDS_SAP_SOURCES=off turns them off). */
  sapEnabled: boolean;
}

export interface SourceDefinition {
  key: string;
  paramsSchema: ZodTypeAny;
  /** One-line parameter help for agents (dashboard_sources_list). */
  paramsHelp: string;
  /** Views that make sense for this source. */
  views: Array<'table' | 'chart' | 'stat'>;
  run(viewer: Viewer, params: unknown, entry: CatalogEntry, rt: SourceRuntime): Promise<SourceDataset>;
}

const myRequests: SourceDefinition = {
  key: 'my_requests',
  paramsSchema: myRequestsParams,
  paramsHelp:
    'view: "list" | "by_process" | "by_month" | "by_status" | "by_company" (default "list"); role: "any" | "requester" | "responsible"; months: 1–24 (default 12); limit: 1–200 (default 50).',
  views: ['table', 'chart', 'stat'],
  async run(viewer, rawParams, entry, rt) {
    const params = myRequestsParams.parse(rawParams);
    const queries = buildMyRequestsQueries(viewer, params, entry.maxRows);
    const [rows, totalRows] = await Promise.all([rt.query(queries.rows), rt.query(queries.total)]);
    return toMyRequestsDataset(params, rows, Number(totalRows[0]?.total ?? 0), entry.maxRows);
  },
};

const olpSalesSummary: SourceDefinition = {
  key: 'olp_sales_summary',
  paramsSchema: olpSalesParams,
  paramsHelp:
    'groupBy: "month" | "customer" | "salesperson" | "product" (default "month"); months: 1–12 (default 6; product at most 3); limit: 1–50 top rows (default 15).',
  views: ['table', 'chart', 'stat'],
  async run(viewer, rawParams, entry, rt) {
    if (entry.companyId === null || !viewer.companyIds.includes(entry.companyId)) {
      throw new SourceAccessError('viewer does not belong to the company of the source');
    }
    if (!rt.sapEnabled) throw new SourceUserError('Las fuentes de SAP están apagadas en este ambiente.', 503);
    const params = olpSalesParams.parse(rawParams);
    const paths = salesPaths(params, salesWindow(params.months));
    const cap = params.groupBy === 'product' ? 5000 : 20000;
    const [invoices, creditNotes, people] = await Promise.all([
      rt.sapGetAll<SapSalesDocument>(entry.companyId, paths.invoices, cap),
      rt.sapGetAll<SapSalesDocument>(entry.companyId, paths.creditNotes, cap),
      params.groupBy === 'salesperson'
        ? rt.sapGetAll<SalesPerson>(entry.companyId, 'SalesPersons?$select=SalesEmployeeCode,SalesEmployeeName', 2000)
        : Promise.resolve([] as SalesPerson[]),
    ]);
    const dataset = aggregateOlpSales(params, invoices, creditNotes, people);
    return { ...dataset, companyId: entry.companyId, truncated: dataset.truncated || invoices.length >= cap || creditNotes.length >= cap };
  },
};

export const SOURCE_REGISTRY: ReadonlyMap<string, SourceDefinition> = new Map(
  [myRequests, olpSalesSummary].map((s) => [s.key, s])
);

/** Error text when the params of a source are invalid, or null (used on save and on render). */
export function checkSourceParams(sourceKey: string, params: SourceParams): string | null {
  const def = SOURCE_REGISTRY.get(sourceKey);
  if (!def) return 'unknown data source';
  const parsed = def.paramsSchema.safeParse(params);
  if (parsed.success) return null;
  const issue = parsed.error.issues[0];
  return `invalid parameters${issue ? ` (${issue.path.join('.') || 'params'}: ${issue.message})` : ''}`;
}
