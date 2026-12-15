/**
 * Visual builder of "Mis tableros" (2026-12-14, pure): the person picks a data source (a view of the
 * catalog), the kind of block and its fields with controls, and this module writes the page
 * definition (OpenUI Lang) for them. The definition is then validated and saved by the same path as
 * a hand-written one (savePage), so the builder cannot do anything the definition could not.
 *
 *   - builderSourceOf: what the builder may offer for a source, from the model AS THIS VIEWER SEES IT
 *     (effectiveModel: sensitive or hidden fields never reach the browser).
 *   - blockProblem: why a block cannot be built yet (Spanish, shown next to the block).
 *   - buildPageSpec: blocks + page filters -> definition.
 */
import { PAGE_CHART_TYPES, PAGE_LIMITS, type PageChartType } from './definition';
import { effectiveModel, type SourceModel } from './model';
import type { CatalogEntry } from './types';

export interface BuilderDimension {
  key: string;
  label: string;
  groupable: boolean;
  filterable: boolean;
}

export interface BuilderMeasure {
  key: string;
  label: string;
  aggregations: string[];
  defaultAggregation: string;
}

export interface BuilderSource {
  key: string;
  label: string;
  description: string | null;
  ownerArea: string;
  /** null = the source has no interactive model: only the hand-written definition can use it. */
  model: { dimensions: BuilderDimension[]; measures: BuilderMeasure[]; dateDimension: string | null } | null;
}

export function builderSourceOf(entry: CatalogEntry, model: SourceModel | undefined): BuilderSource {
  const base = { key: entry.key, label: entry.label, description: entry.description, ownerArea: entry.ownerArea };
  if (!model) return { ...base, model: null };
  const visible = effectiveModel(model, entry.allowedColumns);
  return {
    ...base,
    model: {
      dimensions: visible.dimensions.map((d) => ({ key: d.key, label: d.label, groupable: d.groupable, filterable: d.filterable })),
      measures: visible.measures.map((m) => ({ key: m.key, label: m.label, aggregations: [...m.aggregations], defaultAggregation: m.defaultAggregation })),
      dateDimension: visible.dateDimension,
    },
  };
}

export type BuilderBlockKind = 'stat' | 'chart' | 'table' | 'list' | 'pivot';

export interface BuilderBlock {
  id: string;
  kind: BuilderBlockKind;
  source: string;
  title: string;
  measure?: string;
  agg?: string;
  /** chart / table: dimension to group by. */
  groupBy?: string;
  chart?: PageChartType;
  /** pivot */
  rows?: string;
  columns?: string;
}

export interface BuilderPage {
  blocks: BuilderBlock[];
  /** Dimension keys of the page filters (Slicer). */
  slicers: string[];
  /** Date range filter (DateRange) with its default window in months, or null. */
  dateRange: { months: number } | null;
}

/** Chart kinds offered by the builder (heatmap and combo need extra params: hand-written only). */
export const BUILDER_CHART_TYPES: ReadonlyArray<{ value: PageChartType; label: string }> = [
  { value: 'bar', label: 'Barras' },
  { value: 'barH', label: 'Barras horizontales' },
  { value: 'line', label: 'Línea' },
  { value: 'area', label: 'Área' },
  { value: 'pie', label: 'Torta' },
  { value: 'donut', label: 'Dona' },
  { value: 'funnel', label: 'Embudo' },
];

export const AGG_LABELS: Record<string, string> = {
  sum: 'Suma',
  avg: 'Promedio',
  count: 'Conteo',
  min: 'Mínimo',
  max: 'Máximo',
  median: 'Mediana',
};

export const BLOCK_KIND_LABELS: Record<BuilderBlockKind, string> = {
  stat: 'Indicador',
  chart: 'Gráfica',
  table: 'Tabla resumida',
  list: 'Detalle (lista)',
  pivot: 'Tabla dinámica',
};

function dim(source: BuilderSource, key: string | undefined, need: 'groupable' | 'filterable') {
  return key ? source.model?.dimensions.find((d) => d.key === key && d[need]) : undefined;
}

function measureOf(source: BuilderSource, key: string | undefined) {
  return key ? source.model?.measures.find((m) => m.key === key) : undefined;
}

/** Why the block cannot be built yet, or null when it is complete. */
export function blockProblem(block: BuilderBlock, sources: readonly BuilderSource[]): string | null {
  const source = sources.find((s) => s.key === block.source);
  if (!source) return 'Elija un origen de datos.';
  if (block.kind === 'list') return null;
  if (!source.model) return 'Este origen solo se puede usar escribiendo la definición.';
  if (block.kind !== 'stat' || block.measure) {
    const m = measureOf(source, block.measure);
    if (!m) return 'Elija qué medir.';
    if (block.agg && !m.aggregations.includes(block.agg)) return 'Ese cálculo no aplica a esa medida.';
  }
  if (block.kind === 'chart' || block.kind === 'table') {
    if (!dim(source, block.groupBy, 'groupable')) return 'Elija por qué agrupar.';
    if (block.kind === 'chart' && block.chart && !PAGE_CHART_TYPES.includes(block.chart)) return 'Tipo de gráfica no válido.';
  }
  if (block.kind === 'pivot') {
    if (!dim(source, block.rows, 'groupable')) return 'Elija las filas.';
    if (!dim(source, block.columns, 'groupable')) return 'Elija las columnas.';
    if (block.rows === block.columns) return 'Filas y columnas deben ser distintas.';
  }
  return null;
}

/** Page filters the chosen sources can honor (a dimension is offered if one of them can filter by it). */
export function pageFilterOptions(blocks: readonly BuilderBlock[], sources: readonly BuilderSource[]): { slicers: BuilderDimension[]; hasDate: string | null } {
  const used = sources.filter((s) => blocks.some((b) => b.source === s.key) && s.model);
  const slicers = new Map<string, BuilderDimension>();
  let hasDate: string | null = null;
  for (const s of used) {
    for (const d of s.model!.dimensions) if (d.filterable && d.key !== s.model!.dateDimension && !slicers.has(d.key)) slicers.set(d.key, d);
    hasDate ??= s.model!.dateDimension;
  }
  return { slicers: [...slicers.values()], hasDate };
}

const text = (value: string) => JSON.stringify(value.slice(0, PAGE_LIMITS.maxTitleChars));

function params(entries: Record<string, string | undefined>): string {
  const parts = Object.entries(entries)
    .filter((e): e is [string, string] => Boolean(e[1]))
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
  return `{${parts.join(', ')}}`;
}

function blockLine(block: BuilderBlock, source: BuilderSource, name: string): string {
  const src = JSON.stringify(block.source);
  const m = measureOf(source, block.measure);
  const agg = m && block.agg && block.agg !== m.defaultAggregation ? block.agg : undefined;
  const title = block.title.trim();
  switch (block.kind) {
    case 'stat':
      return `${name} = SourceStat(${src}, ${m ? params({ measure: m.key, agg }) : '{view: "list"}'}, ${text(title || m?.label || source.label)})`;
    case 'chart':
      return `${name} = SourceChart(${src}, ${params({ groupBy: block.groupBy, measure: block.measure, agg })}, ${JSON.stringify(block.chart ?? 'bar')}, ${text(title || `${m?.label ?? ''} por ${dim(source, block.groupBy, 'groupable')?.label ?? ''}`)})`;
    case 'table':
      return `${name} = SourceTable(${src}, ${params({ groupBy: block.groupBy, measure: block.measure, agg })}, ${text(title || source.label)})`;
    case 'list':
      return `${name} = SourceTable(${src}, {view: "list"}, ${text(title || `Detalle · ${source.label}`)})`;
    case 'pivot':
      return `${name} = PivotTable(${src}, ${params({ rows: block.rows, columns: block.columns, values: block.measure, agg: block.agg ?? m?.defaultAggregation })}, ${text(title || source.label)})`;
  }
}

/**
 * The page definition: filters on top (one row), indicators in one row, then every other block in
 * the order the person chose. Incomplete blocks are left out. Returns null when nothing is complete.
 */
export function buildPageSpec(page: BuilderPage, sources: readonly BuilderSource[]): string | null {
  const ready = page.blocks.filter((b) => !blockProblem(b, sources)).slice(0, PAGE_LIMITS.maxSourceNodes);
  if (ready.length === 0) return null;
  const lines: string[] = [];
  const top: string[] = [];
  const { slicers, hasDate } = pageFilterOptions(ready, sources);
  const filterNames: string[] = [];
  page.slicers
    .filter((key) => slicers.some((d) => d.key === key))
    .slice(0, PAGE_LIMITS.maxFilterNodes - 1)
    .forEach((key, i) => {
      const d = slicers.find((x) => x.key === key)!;
      filterNames.push(`f${i + 1}`);
      lines.push(`f${i + 1} = Slicer(${JSON.stringify(d.key)}, ${text(d.label)})`);
    });
  if (page.dateRange && hasDate) {
    const months = Math.max(1, Math.min(PAGE_LIMITS.maxDateRangeMonths, Math.round(page.dateRange.months)));
    filterNames.push('dates');
    lines.push(`dates = DateRange(${JSON.stringify(hasDate)}, "Fecha", ${months})`);
  }
  if (filterNames.length) {
    lines.unshift(`filters = Stack([${filterNames.join(', ')}], "row")`);
    top.push('filters');
  }
  const stats: string[] = [];
  const rest: string[] = [];
  ready.forEach((b, i) => {
    const name = `${b.kind === 'stat' ? 'kpi' : 'block'}${i + 1}`;
    lines.push(blockLine(b, sources.find((s) => s.key === b.source)!, name));
    (b.kind === 'stat' ? stats : rest).push(name);
  });
  if (stats.length) {
    lines.push(`kpis = Stack([${stats.join(', ')}], "row")`);
    top.push('kpis');
  }
  return [`root = Stack([${[...top, ...rest].join(', ')}])`, ...lines].join('\n');
}
