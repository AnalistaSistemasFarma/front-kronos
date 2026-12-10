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
import { SourceUserError, type CatalogEntry, type DatasetColumn, type SourceDataset, type Viewer } from '../my-dashboards/types';
import { isSensitiveColumn } from '../my-dashboards/columns';
import { derivationOf } from './derivations';
import { buildCatalogParamsSchema, catalogParamsHelp, type CatalogParamsShape } from './params';
import { buildFactsQuery, CatalogSqlError, type CatalogSqlQuery } from './sql-builder';
import type { CatalogField, CatalogSourceConfig } from './types';

export interface CatalogRuntimeDeps {
  /** Runs a read-only query on an allowlisted connection (./connections.ts). */
  exec(connection: string, q: CatalogSqlQuery): Promise<Array<Record<string, unknown>>>;
  /** Departments of the viewer (department rules). */
  departmentsOf(userId: string): Promise<number[]>;
  now?(): Date;
}

export interface BuiltCatalogSource {
  definition: SourceDefinition;
  config: CatalogSourceConfig;
  /** Visible to whoever may use the source (plus month/date/group/count of the static views). */
  normalKeys: string[];
  /** Visible only with can_view_sensitive. */
  sensitiveKeys: string[];
  shape: CatalogParamsShape;
}

const MODEL_PARAM_KEYS = ['groupBy', 'measure', 'agg', 'drill', 'sparkline', 'rows', 'columns', 'values', 'series', 'sort', 'compare', 'calc'];
/** Columns of the static views (group/count) and the date dimensions the factory adds. */
export const STATIC_KEYS = ['group', 'count'] as const;

/** Fields that may ever be shown: not blocked and without a sensitive-looking key (code floor). */
export function visibleFields(config: Pick<CatalogSourceConfig, 'fields'>): CatalogField[] {
  return config.fields.filter((f) => f.sensitivity !== 'blocked' && !isSensitiveColumn(f.key));
}

function measureFormat(f: CatalogField): MeasureDecl['format'] {
  if (f.format === 'money') return 'money';
  if (f.format === 'count') return 'count';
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
  if (f.kind === 'measure' || f.dataType === 'number') {
    const n = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  return String(raw).trim().slice(0, 200);
}

export function buildModel(config: CatalogSourceConfig): SourceModel {
  const fields = visibleFields(config);
  const dimensions: DimensionDecl[] = fields
    .filter((f) => f.kind === 'dimension')
    .map((f) => {
      const order = derivationOf(f.derivation)?.order;
      return {
        key: f.key,
        label: f.label,
        filterable: f.filterable,
        groupable: f.groupable,
        kind: f.dataType === 'date' ? 'date' : 'text',
        ...(order ? { order } : {}),
      };
    });
  if (config.dateColumn) {
    dimensions.push({ key: 'month', label: 'Mes', filterable: true, groupable: true, kind: 'month' });
    dimensions.push({ key: 'date', label: 'Fecha', filterable: false, groupable: true, kind: 'date' });
  }
  const measures: MeasureDecl[] = fields
    .filter((f) => f.kind === 'measure')
    .map((f) => ({
      key: f.key,
      label: f.label,
      aggregations: f.allowedAggs,
      defaultAggregation: f.defaultAgg ?? f.allowedAggs[0],
      format: measureFormat(f),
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
    maxMonths: config.maxLookbackMonths,
    maxLineMonths: config.maxLookbackMonths,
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
  const dateKeys = config.dateColumn ? ['month', 'date'] : [];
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
    const at = now();
    const facts: FactRow[] = rows.slice(0, cap).map((r) => {
      const lower: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(r)) lower[k.toLowerCase()] = v;
      const fact: FactRow = {};
      for (const f of fields) {
        const d = derivationOf(f.derivation);
        if (d) {
          const inputRow: Record<string, unknown> = {};
          for (const c of d.inputs) inputRow[c] = lower[c.toLowerCase()];
          fact[f.key] = d.compute(inputRow, at);
        } else {
          fact[f.key] = factValue(f, lower[String(f.columnName).toLowerCase()]);
        }
      }
      if (config.dateColumn) {
        const day = dateOnly(lower[config.dateColumn.toLowerCase()]);
        fact.date = day;
        fact.month = day ? day.slice(0, 7) : null;
      }
      return fact;
    });
    return { facts, truncated: rows.length > cap, companyId: null };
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
    views: ['table', 'chart', 'stat', 'pivot'],
    model,
    isModelBlock(params: SourceParams, view: SourceView) {
      return view === 'pivot' || [...MODEL_PARAM_KEYS, ...shape.extra.map((e) => e.name)].some((k) => params[k] !== undefined);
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
    async run(viewer, rawParams, entry): Promise<SourceDataset> {
      const params = paramsSchema.parse(rawParams) as { view: string; role: string; months: number; limit: number };
      const window = salesWindow(Math.min(params.months, config.maxLookbackMonths), now());
      const set = await loadFacts(viewer, { window, lines: false, role: params.role as FactRequest['role'] }, entry);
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
      } else if (dim.kind === 'month' || dim.kind === 'date') groups.sort((a, b) => a[0].localeCompare(b[0]));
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
