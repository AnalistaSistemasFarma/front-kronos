/**
 * Catalog rows -> SourceDefinition of "Mis tableros" (pure: the database arrives through
 * CatalogRuntimeDeps). The result plugs into the same engine as the code sources: params
 * validation, static views, interactive model (filters, cross-filter, drill, pivot, series,
 * sort), export and the agent tools.
 *
 * Sensitivity:
 *   - blocked   never selected, never in the model;
 *   - sensitive in the model, but the CatalogEntry of a viewer lists it only when a matching
 *               data_source_access row has can_view_sensitive = 1 (./entry.ts). effectiveModel
 *               drops it otherwise and loadFacts never SELECTs it;
 *   - normal    visible to whoever may use the source.
 * The code pattern of sensitive names (lib/my-dashboards/columns.ts) still applies on top.
 */
import type { SourceParams, SourceView } from '../my-dashboards/definition';
import { keyOf, type DimensionDecl, type DimensionFilter, type FactRow, type HierarchyDecl, type MeasureDecl, type SourceModel } from '../my-dashboards/model';
import type { FactRequest, FactSet, SourceDefinition } from '../my-dashboards/sources/registry';
import { salesWindow } from '../my-dashboards/sources/olp-sales-summary';
import type { SliceCompany } from '../my-dashboards/loading/slices';
import { SourceUserError, type CatalogEntry, type DatasetColumn, type SourceDataset, type Viewer } from '../my-dashboards/types';
import { isSensitiveColumn } from '../my-dashboards/columns';
import { derivationOf } from './derivations';
import { buildCatalogParamsSchema, catalogParamsHelp, type CatalogParamsShape } from './params';
import { buildFactsQuery, CatalogSqlError, type CatalogSqlQuery } from './sql-builder';
import type { CatalogField, CatalogSourceConfig } from './types';
import { VALUE_MAPS, valueMapResolver, type ValueMapRow } from './value-maps';
import { baseHeadersPath, baseRanges, indexBaseHeaders, type BaseHeader, type BaseRef } from './sap-links';
import { attachLines, isSapLineColumn, paymentInvoiceType, lookupsNeeded, SAP_FAMILIES, sapDocumentRows, sapFamilyPaths, type SapCrossjoinRow, type SapDocument, type SapLookups } from './sap-documents';
import { CYCLE_STEPS, purchaseCycleRows, unifyPeople, type ChainRow } from './purchase-cycle';
import { SAP_VIEW_EXTRA_COLUMNS, sapViewPath } from './sap-views';
import { NEXO_MAX_ROWS, nexoCompanyKey, nexoViewQuery } from './nexo-views';
import { compareWeeks, weekLabel } from '../my-dashboards/week';

/** Read-only Service Layer access (the same path as olp_sales_summary). */
export interface CatalogSapDeps {
  enabled: boolean;
  /** Rows of a value map of the catalog (./value-maps.ts), e.g. cost_factor. */
  valueMap?(key: string): readonly ValueMapRow[];
  /** Companies with an active Service Layer endpoint (id + name). */
  companies(): Promise<Array<{ id: number; name: string; lane?: string; backend?: string }>>;
  getAll<T>(companyId: number, path: string, cap: number): Promise<T[]>;
}

/**
 * Rows of a sap_view origin (./sap-views.ts): the view exposed to the Service Layer, read from each
 * viewer company that has it (SQLViews), one after another, with only the columns the fields use.
 */
async function loadSapViewRows(config: CatalogSourceConfig, viewer: Viewer, window: { from: string; to: string } | null, columns: readonly string[], sap: CatalogSapDeps): Promise<{ rows: Array<Record<string, unknown>>; truncated: boolean; companyId: number | null }> {
  if (!sap.enabled) throw new SourceUserError('Las fuentes de SAP están apagadas en este ambiente.', 503);
  if (config.rules.length === 0) return { rows: [], truncated: false, companyId: null };
  let allowed = viewer.companyIds;
  for (const r of config.rules) if (r.type === 'company' && r.mapping.companies?.length) allowed = allowed.filter((c) => r.mapping.companies!.includes(c));
  const companies = (await sap.companies()).filter((c) => allowed.includes(c.id));
  const cap = config.maxFacts;
  const path = sapViewPath(config.object, columns, config.dateColumn, window);
  const rows: Array<Record<string, unknown>> = [];
  let truncated = false;
  let read = 0;
  let lastCompany: number | null = null;
  for (const company of companies) {
    const views = await cachedLookup(`views|${company.id}`, () => sap.getAll<{ Name?: string }>(company.id, 'SQLViews?$select=Name', 1000));
    if (!views.some((v) => String(v.Name ?? '').toLowerCase() === config.object.toLowerCase())) continue;
    try {
      const got = await sap.getAll<Record<string, unknown>>(company.id, path, cap);
      if (got.length >= cap) truncated = true;
      for (const r of got) rows.push({ ...r, CompanyId: company.id, CompanyName: company.name });
      read += 1;
      lastCompany = company.id;
    } catch (error) {
      // One company was asked for: the page shows its failure and keeps the other companies.
      if (companies.length === 1) throw error;
      // A company whose copy of the view lacks a column answers 400: the others still count.
      console.warn(`[data-catalog] ${config.key}: view ${config.object} of company ${company.id} failed:`, error instanceof Error ? error.message.slice(0, 200) : error);
    }
  }
  return { rows, truncated: truncated || rows.length > cap, companyId: read === 1 ? lastCompany : null };
}

/** Read-only access to the views published by Nexo GSS (lib/nexo-gss/read.ts). */
export interface CatalogNexoDeps {
  enabled: boolean;
  /** SynerLink companies (id + dbo.company name); each one is mapped to its Nexo GSS key. */
  companies(): Promise<Array<{ id: number; name: string }>>;
  /** One company: rows, or not_found when the view is not published for that company. */
  readView(companyKey: string, view: string, query: string, actor: string | null): Promise<{ status: 'ok'; rows: Array<Record<string, unknown>> } | { status: 'not_found' }>;
}

/**
 * Rows of a nexo_view origin (./nexo-views.ts): the view read through Nexo GSS for each viewer
 * company that has a Nexo GSS key, one after another. A company where the view is not published
 * answers 404 and is skipped; any other failure stops the read (never half the data silently).
 */
async function loadNexoViewRows(config: CatalogSourceConfig, viewer: Viewer, window: { from: string; to: string } | null, columns: readonly string[], nexo: CatalogNexoDeps): Promise<{ rows: Array<Record<string, unknown>>; truncated: boolean; companyId: number | null }> {
  if (!nexo.enabled) throw new SourceUserError('Nexo GSS no está configurado en este ambiente.', 503);
  if (config.rules.length === 0) return { rows: [], truncated: false, companyId: null };
  let allowed = viewer.companyIds;
  for (const r of config.rules) if (r.type === 'company' && r.mapping.companies?.length) allowed = allowed.filter((c) => r.mapping.companies!.includes(c));
  const companies = (await nexo.companies()).filter((c) => allowed.includes(c.id));
  const query = nexoViewQuery(columns, config.dateColumn, window, SAP_VIEW_EXTRA_COLUMNS.map((c) => c.name));
  const cap = Math.min(config.maxFacts, NEXO_MAX_ROWS);
  const rows: Array<Record<string, unknown>> = [];
  let read = 0;
  let lastCompany: number | null = null;
  for (const company of companies) {
    const key = nexoCompanyKey(company.name);
    if (!key) continue;
    const got = await nexo.readView(key, config.object, query, viewer.email || null);
    if (got.status === 'not_found') continue;
    for (const r of got.rows) rows.push({ ...r, CompanyId: company.id, CompanyName: company.name });
    read += 1;
    lastCompany = company.id;
  }
  return { rows, truncated: rows.length > cap, companyId: read === 1 ? lastCompany : null };
}

export interface CatalogRuntimeDeps {
  /** Runs a read-only query on an allowlisted connection (./connections.ts). */
  exec(connection: string, q: CatalogSqlQuery): Promise<Array<Record<string, unknown>>>;
  /** Departments of the viewer (department rules). */
  departmentsOf(userId: string): Promise<number[]>;
  /** sap_documents origins. */
  sap?: CatalogSapDeps;
  /** nexo_view origins. */
  nexo?: CatalogNexoDeps;
  /** Family purchase_cycle. */
  cycle?: CatalogCycleDeps;
  now?(): Date;
}

/** True when the field only exists on line facts (sap_documents line columns). */
export function isLineField(config: Pick<CatalogSourceConfig, 'originType' | 'object'>, f: Pick<CatalogField, 'columnName'>): boolean {
  // Families read at line grain always: no field forces a second (line) read.
  if (config.originType !== 'sap_documents' || SAP_FAMILIES.get(config.object)?.grain === 'line') return false;
  return isSapLineColumn(f.columnName);
}

const lookupCache = new Map<string, { at: number; value: unknown }>();
async function cachedLookup<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = lookupCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value as T;
  const value = await load();
  lookupCache.set(key, { at: Date.now(), value });
  return value;
}

/** Stored chains of the purchase cycle (./purchase-cycle-store.ts): dashboards never read SAP for them. */
export interface CatalogCycleDeps {
  read(companyIds: readonly number[], window: { from: string; to: string }): Promise<Array<{ companyId: number; refreshedAt: Date; rows: ChainRow[] }>>;
}

/** "2026-12-22 09:15" in Colombia (UTC-5, no daylight saving). */
const localTime = (at: Date) => new Date(at.getTime() - 5 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ');

/** Purchase chains of the companies the caller already limited to the viewer's. */
async function loadCycleRows(companies: ReadonlyArray<{ id: number; name: string }>, window: { from: string; to: string }, cycle: CatalogCycleDeps): Promise<{ rows: Array<Record<string, unknown>>; truncated: boolean; companyId: number | null; refreshedAt?: number }> {
  const names = new Map(companies.map((c) => [c.id, c.name]));
  const snapshots = (await cycle.read([...names.keys()], window)).filter((s) => names.has(s.companyId));
  if (companies.length > 0 && snapshots.length === 0) throw new SourceUserError('Los tiempos de compras se están preparando. Intente de nuevo en unos minutos.', 503);
  const rows: Array<Record<string, unknown>> = [];
  for (const s of snapshots) rows.push(...purchaseCycleRows(s.rows, { id: s.companyId, name: names.get(s.companyId)! }, window, localTime(s.refreshedAt)));
  unifyPeople(rows);
  const byDay = (a: Record<string, unknown>, b: Record<string, unknown>) => (a.ChainDate === b.ChainDate ? 0 : String(a.ChainDate) < String(b.ChainDate) ? 1 : -1);
  rows.sort(byDay);
  return {
    rows,
    // A company without its first run is missing: the block is marked as partial.
    truncated: snapshots.length < companies.length,
    companyId: companies.length === 1 ? companies[0].id : null,
    ...(snapshots.length ? { refreshedAt: Math.min(...snapshots.map((s) => s.refreshedAt.getTime())) } : {}),
  };
}

/**
 * Rows of a sap_documents origin for the viewer: companies = viewer companies ∩ companies with
 * Service Layer ∩ company rules. GET only, one company at a time in parallel.
 */
async function loadSapRows(
  config: CatalogSourceConfig,
  viewer: Viewer,
  window: { from: string; to: string },
  lines: boolean,
  columns: readonly string[],
  sap: CatalogSapDeps,
  cycle?: CatalogCycleDeps
): Promise<{ rows: Array<Record<string, unknown>>; truncated: boolean; companyId: number | null; refreshedAt?: number }> {
  const family = SAP_FAMILIES.get(config.object);
  if (!sap.enabled && family?.kind !== 'cycle') throw new SourceUserError('Las fuentes de SAP están apagadas en este ambiente.', 503);
  if (!family) throw new SourceUserError('La configuración de este origen de datos no es válida.', 422);
  if (config.rules.length === 0) return { rows: [], truncated: false, companyId: null }; // no rule = no rows
  let allowed = viewer.companyIds;
  for (const r of config.rules) if (r.type === 'company' && r.mapping.companies?.length) allowed = allowed.filter((c) => r.mapping.companies!.includes(c));
  const companies = (await sap.companies()).filter((c) => allowed.includes(c.id));
  if (family.kind === 'cycle') {
    if (!cycle) throw new SourceUserError('Los tiempos de compras no están disponibles.', 503);
    return loadCycleRows(companies, window, cycle);
  }
  const cap = config.maxFacts;
  const needs = lookupsNeeded(columns);
  let truncated = false;
  const rows: Array<Record<string, unknown>> = [];
  // One company after another (the Service Layer reads are serialized anyway: my-dashboards/db.ts).
  for (const company of companies) {
    const people = await cachedLookup(`sp|${company.id}`, () => sap.getAll<{ SalesEmployeeCode?: number; SalesEmployeeName?: string }>(company.id, 'SalesPersons?$select=SalesEmployeeCode,SalesEmployeeName&$orderby=SalesEmployeeCode', 2000));
    const lookups: SapLookups = { salesPeople: new Map(people.map((p) => [Number(p.SalesEmployeeCode), String(p.SalesEmployeeName ?? '').trim()])) };
    if (needs.has('factor')) {
      const def = VALUE_MAPS.get('cost_factor')!;
      lookups.factor = valueMapResolver(sap.valueMap?.('cost_factor') ?? [], def.fallback);
      needs.add('itemGroups'); // the factor falls back to the item group
    }
    if ((lines || family.grain === 'line') && needs.has('itemGroups')) {
      lookups.itemGroups = await cachedLookup(`ig|${company.id}`, async () => {
        const items = await sap.getAll<{ ItemCode?: string; ItemsGroupCode?: number }>(company.id, 'Items?$select=ItemCode,ItemsGroupCode&$orderby=ItemCode', 50000);
        const groups = await sap.getAll<{ Number?: number; GroupName?: string }>(company.id, 'ItemGroups?$select=Number,GroupName&$orderby=Number', 2000);
        const names = new Map(groups.map((g) => [Number(g.Number), String(g.GroupName ?? '').trim()]));
        return new Map(items.map((i) => [String(i.ItemCode), names.get(Number(i.ItemsGroupCode)) ?? 'Sin grupo']));
      });
    }
    if (needs.has('partnerGroups')) {
      lookups.partnerGroups = await cachedLookup(`bpg|${company.id}`, async () => {
        const partners = await sap.getAll<{ CardCode?: string; GroupCode?: number }>(company.id, 'BusinessPartners?$select=CardCode,GroupCode&$orderby=CardCode', 50000);
        const groups = await sap.getAll<{ Code?: number; Name?: string }>(company.id, 'BusinessPartnerGroups?$select=Code,Name&$orderby=Code', 2000);
        const names = new Map(groups.map((g) => [Number(g.Code), String(g.Name ?? '').trim()]));
        return new Map(partners.map((p) => [String(p.CardCode), names.get(Number(p.GroupCode)) ?? 'Sin grupo']));
      });
    }
    // Links need the line bases even for header facts.
    const withLinks = needs.has('links');
    const lineFacts = lines || family.grain === 'line';
    for (const { entity, path, linesPath } of sapFamilyPaths(family, window, lineFacts || withLinks)) {
      let docs = await sap.getAll<SapDocument>(company.id, path, cap);
      if (docs.length >= cap) truncated = true;
      if (linesPath) {
        const lineRows = await sap.getAll<SapCrossjoinRow>(company.id, linesPath, cap * 10);
        if (lineRows.length >= cap * 10) truncated = true;
        docs = attachLines(docs, lineRows, entity.name, family.kind === 'transfer' ? 'StockTransferLines' : 'DocumentLines');
      }
      if (withLinks) {
        const refs: BaseRef[] = [];
        for (const d of docs) {
          for (const l of d.DocumentLines ?? []) if (l.BaseType && l.BaseEntry) refs.push({ type: Number(l.BaseType), entry: Number(l.BaseEntry) });
          // Payments: the applied invoices are the bases.
          for (const p of d.PaymentInvoices ?? []) {
            const type = paymentInvoiceType(p.InvoiceType);
            if (type && p.DocEntry) refs.push({ type, entry: Number(p.DocEntry) });
          }
        }
        const index = new Map<string, { day: string; docNum: number | null }>();
        for (const [type, range] of baseRanges(refs)) {
          const headers = await sap.getAll<BaseHeader>(company.id, baseHeadersPath(type, range), 200000);
          for (const [k, v] of indexBaseHeaders(type, headers)) if (range.entries.has(Number(k.split('|')[1]))) index.set(k, v);
        }
        lookups.bases = index;
      }
      rows.push(
        ...sapDocumentRows(docs, entity, company, lookups, lineFacts, {
          includeCancelled: family.includeCancelled,
          kind: family.kind,
          buyerFallback: family.group === 'sales' ? 'Sin vendedor' : 'Sin comprador',
        })
      );
    }
  }
  return { rows, truncated: truncated || rows.length > cap, companyId: companies.length === 1 ? companies[0].id : null };
}

export interface BuiltCatalogSource {
  definition: SourceDefinition;
  config: CatalogSourceConfig;
  /** Visible to whoever may use the source (plus the date dimensions and group/count of the static views). */
  normalKeys: string[];
  /** Visible only with can_view_sensitive. */
  sensitiveKeys: string[];
  shape: CatalogParamsShape;
}

const MODEL_PARAM_KEYS = ['groupBy', 'measure', 'agg', 'drill', 'sparkline', 'rows', 'columns', 'values', 'series', 'sort', 'compare', 'calc', 'measures', 'top'];
/** Columns of the static views (group/count) and the date dimensions the factory adds. */
export const STATIC_KEYS = ['group', 'count'] as const;
/** Dimensions every catalog source with a date column derives from it (same order as the model). */
export const DATE_DERIVED_KEYS = ['month', 'week', 'date', 'year', 'month_of_year'] as const;
/** Values of the month_of_year dimension, in calendar order. */
export const MONTH_NAMES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'] as const;
/** Years in ascending order (2000–2049), so year series and rows read left to right. */
const YEAR_ORDER = Array.from({ length: 50 }, (_, i) => String(2000 + i));

/** Fields that may ever be shown: not blocked and without a sensitive-looking key (code floor). */
export function visibleFields(config: Pick<CatalogSourceConfig, 'fields'>): CatalogField[] {
  return config.fields.filter((f) => f.sensitivity !== 'blocked' && !isSensitiveColumn(f.key));
}

function measureFormat(f: CatalogField): MeasureDecl['format'] {
  if (f.format === 'money') return 'money';
  if (f.format === 'count') return 'count';
  if (f.format === 'percent') return 'percent';
  return 'number';
}

function dateOnly(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  return null;
}

/** View value -> fact value (text, number or null). */
export function factValue(f: Pick<CatalogField, 'kind' | 'dataType'>, raw: unknown): string | number | null {
  if (raw === null || raw === undefined) return null;
  if (f.dataType === 'date') return dateOnly(raw);
  if (f.dataType === 'bool') return raw === true || raw === 1 || raw === '1' ? 'Sí' : 'No';
  if (f.dataType === 'number') {
    const n = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  return String(raw).trim().slice(0, 200);
}

function sapFamily(config: Pick<CatalogSourceConfig, 'originType' | 'object'>) {
  return config.originType === 'sap_documents' ? SAP_FAMILIES.get(config.object) : undefined;
}

/** SAP documents are read by DocDate; views by their date column. Other families may differ, so they do not share windows. */
function windowByDate(config: CatalogSourceConfig): boolean {
  if (!config.dateColumn) return false;
  if (config.originType === 'sap_view' || config.originType === 'nexo_view') return true;
  const kind: string | undefined = sapFamily(config)?.kind;
  return config.dateColumn === 'DocDate' && (kind === 'document' || kind === 'transfer' || kind === 'payment');
}

export function buildModel(config: CatalogSourceConfig): SourceModel {
  const fields = visibleFields(config);
  const dimensions: DimensionDecl[] = fields
    .filter((f) => f.kind === 'dimension')
    .map((f) => {
      const order = derivationOf(f.derivation)?.order ?? (sapFamily(config)?.kind === 'cycle' && f.columnName === 'CurrentStep' ? CYCLE_STEPS : undefined);
      return {
        key: f.key,
        label: f.label,
        filterable: f.filterable,
        groupable: f.groupable,
        kind: f.dataType === 'date' ? 'date' : 'text',
        ...(order ? { order } : {}),
        ...(isLineField(config, f) ? { lineLevel: true } : {}),
      };
    });
  if (config.dateColumn) {
    dimensions.push({ key: 'month', label: 'Mes', filterable: true, groupable: true, kind: 'month' });
    // ISO week (Monday start) of the date column, Bogotá calendar: "Sem 49 · 30 nov" (../my-dashboards/week.ts).
    dimensions.push({ key: 'week', label: 'Semana', filterable: true, groupable: true, kind: 'week' });
    dimensions.push({ key: 'date', label: 'Fecha', filterable: false, groupable: true, kind: 'date' });
    // Year and month of the year: year-over-year charts and tables (series "year", rows "month_of_year").
    dimensions.push({ key: 'year', label: 'Año', filterable: true, groupable: true, kind: 'text', order: YEAR_ORDER });
    dimensions.push({ key: 'month_of_year', label: 'Mes del año', filterable: true, groupable: true, kind: 'text', order: MONTH_NAMES });
  }
  const measures: MeasureDecl[] = fields
    .filter((f) => f.kind === 'measure')
    .map((f) => ({
      key: f.key,
      label: f.label,
      aggregations: f.allowedAggs,
      defaultAggregation: f.defaultAgg ?? f.allowedAggs[0],
      format: measureFormat(f),
      // A view returns NULL when there is nothing to measure (e.g. days to resolve of an open task): never shown as 0.
      ...(config.originType === 'sql_view' || sapFamily(config)?.kind === 'cycle' ? { emptyIsMissing: true } : {}),
      // A count-only measure counts DISTINCT values (e.g. documents over line facts).
      ...(f.allowedAggs.length === 1 && f.allowedAggs[0] === 'count' ? { distinctOf: f.key } : {}),
      ...(isLineField(config, f) ? { lineLevel: true } : {}),
    }));
  const byKey = new Map<string, Array<{ key: string; label: string; level: number }>>();
  for (const f of fields) {
    if (f.kind !== 'dimension' || !f.groupable) continue;
    for (const h of f.hierarchies) {
      const list = byKey.get(h.key) ?? [];
      list.push({ key: f.key, label: f.label, level: h.level });
      byKey.set(h.key, list);
    }
  }
  const hierarchies: HierarchyDecl[] = [...byKey.entries()]
    .map(([key, levels]) => {
      const sorted = levels.sort((a, b) => a.level - b.level);
      return { key, label: sorted.map((l) => l.label).join(' › '), levels: sorted.map((l) => l.key) };
    })
    .filter((h) => h.levels.length > 1);
  return {
    dimensions,
    measures,
    hierarchies,
    dateDimension: config.dateColumn ? 'date' : null,
    maxMonths: Math.min(config.maxLookbackMonths, sapFamily(config)?.maxMonths ?? config.maxLookbackMonths),
    maxLineMonths: Math.min(config.maxLookbackMonths, sapFamily(config)?.maxLineMonths ?? config.maxLookbackMonths),
    maxFacts: config.maxFacts,
    maxLookbackMonths: config.maxLookbackMonths,
  };
}

export function paramsShapeOf(config: CatalogSourceConfig, model: SourceModel): CatalogParamsShape {
  const extra = visibleFields(config)
    .map((f) => derivationOf(f.derivation)?.param)
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  const uniqueExtra = [...new Map(extra.map((p) => [p.name, p])).values()];
  return {
    groupable: model.dimensions.filter((d) => d.groupable).map((d) => d.key),
    measures: model.measures.map((m) => m.key),
    hierarchies: model.hierarchies.map((h) => h.key),
    userRuleKeys: config.rules.filter((r) => r.type === 'user_column' && r.key).map((r) => r.key!),
    maxLookbackMonths: config.maxLookbackMonths,
    maxRows: config.maxRows,
    extra: uniqueExtra.map((p) => ({ name: p.name, pattern: p.pattern })),
  };
}

/**
 * Builds the source. `knownColumns` = sys.columns of the view (identifiers are re-checked
 * by the SQL builder on every query).
 */
export function buildCatalogSource(config: CatalogSourceConfig, knownColumns: ReadonlySet<string>, deps: CatalogRuntimeDeps): BuiltCatalogSource {
  const model = buildModel(config);
  const shape = paramsShapeOf(config, model);
  const paramsSchema = buildCatalogParamsSchema(shape);
  const visible = visibleFields(config);
  const dateKeys = config.dateColumn ? [...DATE_DERIVED_KEYS] : [];
  const normalKeys = [...visible.filter((f) => f.sensitivity === 'normal').map((f) => f.key), ...dateKeys, ...STATIC_KEYS];
  const sensitiveKeys = visible.filter((f) => f.sensitivity === 'sensitive').map((f) => f.key);
  const now = () => deps.now?.() ?? new Date();

  /** Fields this viewer may read (entry.allowedColumns is per viewer: ./entry.ts). */
  function readableFields(entry: CatalogEntry): CatalogField[] {
    const allowed = new Set(entry.allowedColumns.map((c) => c.toLowerCase()));
    return visible.filter((f) => allowed.has(f.key.toLowerCase()));
  }

  async function loadFacts(viewer: Viewer, req: FactRequest, entry: CatalogEntry): Promise<FactSet> {
    const fields = readableFields(entry);
    const columns: string[] = [];
    for (const f of fields) {
      const d = derivationOf(f.derivation);
      if (d) columns.push(...d.inputs);
      else if (f.columnName) columns.push(f.columnName);
    }
    if (config.dateColumn) columns.push(config.dateColumn);
    if (config.originType === 'sap_view') {
      if (!deps.sap) throw new SourceUserError('Las fuentes de SAP no están disponibles.', 503);
      const earliestSap = salesWindow(config.maxLookbackMonths, now()).from;
      const w = config.dateColumn ? { from: req.window.from < earliestSap ? earliestSap : req.window.from, to: req.window.to } : null;
      const viewRows = await loadSapViewRows(config, viewer, w, columns, deps.sap);
      return { facts: toFacts(viewRows.rows.slice(0, config.maxFacts), fields), truncated: viewRows.truncated, companyId: viewRows.companyId };
    }
    if (config.originType === 'nexo_view') {
      if (!deps.nexo) throw new SourceUserError('Nexo GSS no está disponible.', 503);
      const earliestNexo = salesWindow(config.maxLookbackMonths, now()).from;
      const w = config.dateColumn ? { from: req.window.from < earliestNexo ? earliestNexo : req.window.from, to: req.window.to } : null;
      const viewRows = await loadNexoViewRows(config, viewer, w, columns, deps.nexo);
      const cap = Math.min(config.maxFacts, NEXO_MAX_ROWS);
      return { facts: toFacts(viewRows.rows.slice(0, cap), fields), truncated: viewRows.truncated, companyId: viewRows.companyId };
    }
    if (config.originType === 'sap_documents') {
      if (!deps.sap) throw new SourceUserError('Las fuentes de SAP no están disponibles.', 503);
      const earliestSap = salesWindow(config.maxLookbackMonths, now()).from;
      const w = { from: req.window.from < earliestSap ? earliestSap : req.window.from, to: req.window.to };
      const sapRows = await loadSapRows(config, viewer, w, req.lines, columns, deps.sap, deps.cycle);
      return { facts: toFacts(sapRows.rows.slice(0, config.maxFacts), fields), truncated: sapRows.truncated || sapRows.rows.length > config.maxFacts, companyId: sapRows.companyId, ...(sapRows.refreshedAt ? { refreshedAt: sapRows.refreshedAt } : {}) };
    }
    const needsDepartments = config.rules.some((r) => r.type === 'department');
    const scope = {
      userId: viewer.userId,
      companyIds: viewer.companyIds,
      departmentIds: needsDepartments ? await deps.departmentsOf(viewer.userId) : [],
    };
    // Never read further back than max_lookback_months, whatever the window asks for.
    const earliest = salesWindow(config.maxLookbackMonths, now()).from;
    const window = config.dateColumn ? { from: req.window.from < earliest ? earliest : req.window.from, to: req.window.to } : null;
    let q: CatalogSqlQuery;
    try {
      q = buildFactsQuery(config, knownColumns, scope, { columns, window, role: req.role ?? 'any', cap: config.maxFacts });
    } catch (error) {
      if (error instanceof CatalogSqlError) throw new SourceUserError('La configuración de este origen de datos no es válida.', 422);
      throw error;
    }
    const rows = await deps.exec(config.connection, q);
    const cap = config.maxFacts;
    return { facts: toFacts(rows.slice(0, cap), fields), truncated: rows.length > cap, companyId: null };
  }

  /** Facts of a static view (list or count by a dimension): its own months, never the page dates. */
  function staticRequest(rawParams: SourceParams, entry: CatalogEntry): FactRequest {
    const params = paramsSchema.parse(rawParams) as { view: string; role: string; months: number };
    const allowedKeys = new Set(entry.allowedColumns.map((c) => c.toLowerCase()));
    const lines =
      params.view === 'list'
        ? visible.some((f) => f.list && allowedKeys.has(f.key.toLowerCase()) && isLineField(config, f))
        : Boolean(model.dimensions.find((d) => d.key === params.view.slice(3))?.lineLevel);
    const months = Math.min(params.months, lines ? model.maxLineMonths : model.maxMonths);
    return { window: salesWindow(months, now()), lines, role: params.role as FactRequest['role'] };
  }

  /**
   * SAP and Nexo GSS origins read company by company and their rows carry no person: only the
   * company rules limit them. Anything else (SQL views filter by person, derivations that
   * depend on the current time) is never sliced.
   */
  async function companySlices(viewer: Viewer): Promise<SliceCompany[] | null> {
    // The purchase cycle reads its own stored rows in one query: it never waits for SAP.
    if (sapFamily(config)?.kind === 'cycle') return null;
    if (config.rules.length === 0 || config.rules.some((r) => r.type !== 'all' && r.type !== 'company') || visible.some((f) => f.derivation)) return null;
    const inScope = (id: number) =>
      viewer.companyIds.includes(id) && config.rules.every((r) => r.type !== 'company' || !r.mapping.companies?.length || r.mapping.companies.includes(id));
    if ((config.originType === 'sap_documents' || config.originType === 'sap_view') && deps.sap?.enabled) {
      return (await deps.sap.companies()).filter((c) => inScope(c.id)).map((c) => ({ id: c.id, name: c.name, lane: c.lane ?? 'sap', backend: c.backend }));
    }
    if (config.originType === 'nexo_view' && deps.nexo?.enabled) {
      return (await deps.nexo.companies()).filter((c) => inScope(c.id) && nexoCompanyKey(c.name)).map((c) => ({ id: c.id, name: c.name, lane: 'nexo' }));
    }
    return null;
  }

  /** Source rows (view columns) -> facts keyed by field keys (+ date / month). */
  function toFacts(rows: ReadonlyArray<Record<string, unknown>>, fields: readonly CatalogField[]): FactRow[] {
    const at = now();
    return rows.map((r) => {
      // Column names match exactly almost always; the lower-case copy is built only when one does not.
      let lower: Record<string, unknown> | null = null;
      const cell = (name: string): unknown => {
        if (name in r) return r[name];
        lower ??= Object.fromEntries(Object.entries(r).map(([k, v]) => [k.toLowerCase(), v]));
        return lower[name.toLowerCase()];
      };
      const fact: FactRow = {};
      for (const f of fields) {
        const d = derivationOf(f.derivation);
        if (d) {
          const inputRow: Record<string, unknown> = {};
          for (const c of d.inputs) inputRow[c] = cell(c);
          fact[f.key] = d.compute(inputRow, at);
        } else {
          fact[f.key] = factValue(f, cell(String(f.columnName)));
        }
      }
      if (config.dateColumn) {
        const day = dateOnly(cell(config.dateColumn));
        fact.date = day;
        fact.month = day ? day.slice(0, 7) : null;
        fact.week = weekLabel(day);
        fact.year = day ? day.slice(0, 4) : null;
        fact.month_of_year = day ? MONTH_NAMES[Number(day.slice(5, 7)) - 1] ?? null : null;
      }
      return fact;
    });
  }

  const definition: SourceDefinition = {
    key: config.key,
    paramsSchema,
    paramsHelp: catalogParamsHelp({
      ...shape,
      measureAggs: Object.fromEntries(model.measures.map((m) => [m.key, [...m.aggregations]])),
      filterable: model.dimensions.filter((d) => d.filterable).map((d) => d.key),
      dateDimension: model.dateDimension,
      extraHelp: visible.map((f) => derivationOf(f.derivation)?.param?.help).filter((h): h is string => Boolean(h)),
    }),
    views: ['table', 'chart', 'stat', 'pivot', 'insights'],
    model,
    isModelBlock(params: SourceParams, view: SourceView) {
      return view === 'pivot' || view === 'insights' || [...MODEL_PARAM_KEYS, ...shape.extra.map((e) => e.name)].some((k) => params[k] !== undefined);
    },
    blockFilters(params: SourceParams): DimensionFilter[] {
      const out: DimensionFilter[] = [];
      for (const f of visible) {
        const p = derivationOf(f.derivation)?.param;
        if (!p || typeof params[p.name] !== 'string') continue;
        const values = p.toFilterValues(String(params[p.name]));
        if (values.length) out.push({ dimension: f.key, values });
      }
      return out;
    },
    loadFacts: (viewer, req, entry) => loadFacts(viewer, req, entry),
    companySlices: (viewer) => companySlices(viewer),
    windowByDate: windowByDate(config),
    staticRequest,
    async run(viewer, rawParams, entry, rt): Promise<SourceDataset> {
      const params = paramsSchema.parse(rawParams) as { view: string; role: string; months: number; limit: number };
      const req = staticRequest(rawParams as SourceParams, entry);
      const set = await (rt?.sharedFacts?.(req) ?? loadFacts(viewer, req, entry));
      const summary = { label: config.summaryLabel ?? config.label, value: set.facts.length, format: 'count' as const };
      const cap = Math.min(params.limit, entry.maxRows);
      if (params.view === 'list') {
        const allowed = new Set(entry.allowedColumns.map((c) => c.toLowerCase()));
        const listFields = visible.filter((f) => f.list && allowed.has(f.key.toLowerCase())).sort((a, b) => a.sortOrder - b.sortOrder);
        const columns: DatasetColumn[] = listFields.map((f) => ({
          key: f.key,
          label: f.label,
          ...(f.kind === 'measure' || (f.dataType === 'number' && f.format !== 'text') ? { numeric: true } : {}),
        }));
        const rows = set.facts.slice(0, cap).map((fact) => Object.fromEntries(listFields.map((f) => [f.key, fact[f.key] ?? null])));
        return { columns, rows, summary, truncated: set.truncated || set.facts.length > cap };
      }
      const dimKey = params.view.slice(3);
      const dim = model.dimensions.find((d) => d.key === dimKey && d.groupable);
      if (!dim || !entry.allowedColumns.map((c) => c.toLowerCase()).includes(dim.key.toLowerCase())) {
        throw new SourceUserError('invalid parameters (view)', 400);
      }
      const counts = new Map<string, number>();
      for (const fact of set.facts) counts.set(keyOf(fact[dim.key] ?? null), (counts.get(keyOf(fact[dim.key] ?? null)) ?? 0) + 1);
      let groups = [...counts.entries()];
      if (dim.order?.length) {
        const rank = (v: string) => (dim.order!.indexOf(v) < 0 ? dim.order!.length : dim.order!.indexOf(v));
        groups.sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0], 'es'));
      } else if (dim.kind === 'week') groups.sort((a, b) => compareWeeks(a[0], b[0]));
      else if (dim.kind === 'month' || dim.kind === 'date') groups.sort((a, b) => a[0].localeCompare(b[0]));
      else groups.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'));
      const groupCap = Math.min(cap, 60);
      const truncated = set.truncated || groups.length > groupCap;
      groups = groups.slice(0, groupCap);
      return {
        columns: [
          { key: 'group', label: dim.label },
          { key: 'count', label: config.summaryLabel ?? 'Registros', numeric: true },
        ],
        rows: groups.map(([group, count]) => ({ group, count })),
        summary,
        truncated,
      };
    },
  };
  return { definition, config, normalKeys, sensitiveKeys, shape };
}
