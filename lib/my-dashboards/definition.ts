/**
 * "Mis tableros" (personal generated dashboards, pilot 2026-12-10).
 *
 * A page is ONLY a definition written in OpenUI Lang. It never carries data or
 * SQL: every data component references an approved data source by key
 * (`data_source.source_key`) plus a few typed parameters, and the server
 * resolves it live with the VIEWER's identity (./resolve.ts).
 *
 * Page allowlist (closed): Stack, SourceTable, SourceChart, SourceStat,
 * PivotTable, Slicer and DateRange (pages-2: interactive filters, cross-filter,
 * drill-down and pivot; see ./model.ts and ./interactive.ts).
 * Static DataTable / Chart / StatCard / ApprovalCard are NOT allowed in pages,
 * so a page cannot smuggle data copied from someone else's view.
 *
 * Binding syntax (compatible with OpenUI Lang, positional props):
 *   t = SourceTable("my_requests", {view: "list"}, "Detalle")
 *   c = SourceChart("my_requests", {view: "by_process"}, "bar", "Por proceso")
 *   s = SourceStat("my_requests", {view: "list", role: "requester"}, "Radicadas por mí", "abiertas")
 */
import { createLibrary, createParser, defineComponent, type ElementNode } from '@openuidev/lang-core';
import { z } from 'zod/v4';
import { OPENUI_LIMITS } from '../chat/openui/library';
import { comboError } from './analytics';

/**
 * Chart kinds a SourceChart may use: the ones that draw a grouped view (one value per group).
 * combo takes its series from the block param `measures` (the last one is a line on the right axis);
 * gauge needs a target, so it stays chat-only.
 */
export const PAGE_CHART_TYPES = ['bar', 'barH', 'stacked', 'stackedH', 'line', 'area', 'pie', 'donut', 'funnel', 'heatmap', 'combo'] as const;
export type PageChartType = (typeof PAGE_CHART_TYPES)[number];
import {
  fail,
  isElement,
  oneOf,
  optionalText,
  parseOpenUiWith,
  requiredText,
  type ChatUiNodeOf,
} from '../chat/openui/parse';

/** Version tag stored with each page version (generated_page_version.library_version). */
export const PAGE_LIBRARY_VERSION = 'pages-2';

export const PAGE_LIMITS = {
  /** Characters of one page definition (the column allows 50.000; the parser caps it lower). */
  maxSpecChars: OPENUI_LIMITS.maxSourceChars,
  /**
   * Source components in one page. The facts of a source and window are loaded ONCE per page
   * open and shared by its blocks (interactive.ts factsFor), so blocks are cheap; 40 fits a
   * report-like page (e.g. the purchasing template, 9 sections).
   */
  maxSourceNodes: 40,
  /** Keys in the params object of one source component. */
  maxParams: 8,
  maxParamChars: 100,
  maxTitleChars: 200,
  /** Slicer and DateRange components in one page. */
  maxFilterNodes: 8,
  /** DateRange default window (months); the source model still caps what a query may span. */
  maxDateRangeMonths: 24,
} as const;

export const DIMENSION_KEY_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

export const SOURCE_KEY_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;
export const PARAM_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/;

export type SourceParamValue = string | number | boolean;
export type SourceParams = Record<string, SourceParamValue>;

export type SourceView = 'table' | 'chart' | 'stat' | 'pivot' | 'insights';

/** A data component of a page, before it is resolved. */
export interface PageSourceNode {
  kind: 'source';
  view: SourceView;
  source: string;
  params: SourceParams;
  /** Table caption, chart title or stat label. */
  title?: string;
  /** Chart type (chart view). */
  chartType?: PageChartType;
  /** Stat hint (stat view). */
  hint?: string;
}

/** A global filter (slicer) of a page, bound to a dimension declared by the sources. */
export interface PageFilterNode {
  kind: 'filter';
  /** 'values' = Filter (pick values); 'date' = DateRange (from/to). */
  filter: 'values' | 'date';
  dimension: string;
  label: string;
  /** Source that lists the values (Filter) — default: first source on the page that declares the dimension. */
  source?: string;
  /** DateRange: default window in months (1–24; the source caps the span). */
  months?: number;
}

/**
 * A section heading of a long page ("report" pages, e.g. the purchasing template): title and
 * optional subtitle. Blocks after it belong to the section until the next one; the PDF prints
 * each section on its own page and the PowerPoint groups its slides.
 */
export interface PageHeadingNode {
  kind: 'heading';
  title: string;
  subtitle?: string;
}

export type PageLeaf = PageSourceNode | PageFilterNode | PageHeadingNode;
export type PageNode = ChatUiNodeOf<PageLeaf>;

const paramValue = z.union([z.string(), z.number(), z.boolean()]);
const sourceProps = {
  source: z.string().describe('Approved data source key, e.g. "my_requests"'),
  params: z.record(z.string(), paramValue).optional().describe('Source parameters, e.g. {view: "by_process"}'),
};

export const SourceTable = defineComponent({
  name: 'SourceTable',
  description: 'Table filled on the server from an approved data source, with the data the VIEWER may see.',
  props: z.object({ ...sourceProps, caption: z.string().optional().describe('Title above the table') }),
  component: null,
});

export const SourceChart = defineComponent({
  name: 'SourceChart',
  description:
    'Chart of a GROUPED view of an approved data source (e.g. {view: "by_month"}). Types: "bar", "barH" (horizontal, rankings), "stacked", "stackedH" (horizontal stacked), "line", "area", "pie", "donut" (share of the total), "funnel", "heatmap" (model block with groupBy = rows and series = columns, e.g. {groupBy: "process", series: "week"}) and "combo" (bars plus the LAST series of {measures: "..."} as a line on a right axis, e.g. a Pareto {groupBy: "supplier", measures: "net_amount:pct,cumulative_pct", limit: 50}).',
  props: z.object({
    ...sourceProps,
    type: z.enum(PAGE_CHART_TYPES).optional().describe('Chart kind (default "bar")'),
    title: z.string().optional().describe('Chart title'),
  }),
  component: null,
});

export const SourceStat = defineComponent({
  name: 'SourceStat',
  description: 'KPI card with the total of an approved data source (row count or summed amount).',
  props: z.object({
    ...sourceProps,
    label: z.string().describe('Metric name'),
    hint: z.string().optional().describe('Short context'),
  }),
  component: null,
});

export const PivotTable = defineComponent({
  name: 'PivotTable',
  description:
    'Pivot table of an approved data source: {rows: dimension, columns: dimension, values: measure, agg: "sum"|"avg"|"count"|"min"|"max"}. The viewer can change rows, columns, values and aggregation (only declared fields). Shows subtotals and totals.',
  props: z.object({ ...sourceProps, title: z.string().optional().describe('Title above the pivot') }),
  component: null,
});

export const Slicer = defineComponent({
  name: 'Slicer',
  description: 'Global filter (slicer) bound to a filterable dimension declared by the page sources, e.g. Slicer("zone", "Zona"). Applies to every block whose source declares it.',
  props: z.object({
    dimension: z.string().describe('Dimension key, e.g. "zone"'),
    label: z.string().describe('Label shown to the viewer'),
    source: z.string().optional().describe('Source that lists the values (default: the first one on the page that declares the dimension)'),
  }),
  component: null,
});

export const DateRange = defineComponent({
  name: 'DateRange',
  description: 'Global date range bound to the date dimension of the sources, e.g. DateRange("date", "Fecha", 6).',
  props: z.object({
    dimension: z.string().describe('Date dimension key, usually "date"'),
    label: z.string().describe('Label shown to the viewer'),
    months: z.number().optional().describe('Default window in months (1–24, default 6; the source caps the span)'),
  }),
  component: null,
});

export const SourceInsights = defineComponent({
  name: 'SourceInsights',
  description:
    'Key findings written from the data of an approved source with fixed sentence templates (no AI). Params i1..i6, each one "share:<dimension>" (largest group and its % of the total), "below:<measure>:<dimension>:<value>" or "above:..." (how many groups are under/over a threshold), "top:<dimension>:<n>" (% held by the n largest) or "range:<measure>:<agg>:<dimension>" (min and max among the groups); measure: the amount used by share and top.',
  props: z.object({ ...sourceProps, title: z.string().optional().describe('Title, e.g. "Hallazgos clave"') }),
  component: null,
});

export const Section = defineComponent({
  name: 'Section',
  description: 'Section heading of a long page, e.g. Section("Resumen ejecutivo", "Visión general del periodo"). Blocks after it belong to the section; the PDF prints each section on its own page.',
  props: z.object({ title: z.string().describe('Section title'), subtitle: z.string().optional().describe('Short context under the title') }),
  component: null,
});

export const PageStack = defineComponent({
  name: 'Stack',
  description: 'Layout container that places its children in a column (default) or a row.',
  props: z.object({
    children: z.array(z.union([SourceTable.ref, SourceChart.ref, SourceStat.ref, PivotTable.ref, SourceInsights.ref, Section.ref, Slicer.ref, DateRange.ref, z.any()])),
    direction: z.enum(['row', 'column']).optional(),
  }),
  component: null,
});

export const ALLOWED_PAGE_COMPONENTS = ['Stack', 'SourceTable', 'SourceChart', 'SourceStat', 'PivotTable', 'SourceInsights', 'Section', 'Slicer', 'DateRange'] as const;

export const pageLibrary = createLibrary({
  components: [PageStack, SourceTable, SourceChart, SourceStat, PivotTable, SourceInsights, Section, Slicer, DateRange],
  root: 'Stack',
  id: 'synerlink-pages',
});

let cachedParser: ReturnType<typeof createParser> | null = null;
function pageParser() {
  return (cachedParser ??= createParser(pageLibrary.toJSONSchema(), 'Stack'));
}

function sourceParams(value: unknown, field: string): SourceParams {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value) || isElement(value)) fail(`${field}: expected {key: value}`);
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > PAGE_LIMITS.maxParams) fail(`${field}: more than ${PAGE_LIMITS.maxParams} parameters`);
  const out: SourceParams = {};
  for (const [key, raw] of entries) {
    if (!PARAM_KEY_PATTERN.test(key)) fail(`${field}: invalid parameter name`);
    if (typeof raw === 'string') {
      if (raw.length > PAGE_LIMITS.maxParamChars) fail(`${field}.${key}: too long`);
      out[key] = raw.trim();
    } else if (typeof raw === 'number' && Number.isFinite(raw)) {
      out[key] = raw;
    } else if (typeof raw === 'boolean') {
      out[key] = raw;
    } else {
      fail(`${field}.${key}: only text, numbers or true/false`);
    }
  }
  return out;
}

function filterLeaf(node: ElementNode): PageFilterNode {
  const p = node.props ?? {};
  const name = node.typeName;
  const dimension = requiredText(p.dimension, 32, `${name}.dimension`);
  if (!DIMENSION_KEY_PATTERN.test(dimension)) fail(`${name}.dimension: invalid dimension key`);
  const label = requiredText(p.label, OPENUI_LIMITS.maxLabelChars, `${name}.label`);
  if (name === 'Slicer') {
    const source = optionalText(p.source, 64, 'Slicer.source');
    if (source !== undefined && !SOURCE_KEY_PATTERN.test(source)) fail('Slicer.source: invalid data source key');
    return { kind: 'filter', filter: 'values', dimension, label, ...(source ? { source } : {}) };
  }
  let months: number | undefined;
  if (p.months !== undefined && p.months !== null) {
    if (typeof p.months !== 'number' || !Number.isInteger(p.months) || p.months < 1 || p.months > PAGE_LIMITS.maxDateRangeMonths) fail(`DateRange.months: 1 to ${PAGE_LIMITS.maxDateRangeMonths}`);
    months = p.months;
  }
  return { kind: 'filter', filter: 'date', dimension, label, ...(months ? { months } : {}) };
}

function sourceLeaf(node: ElementNode): PageLeaf {
  const p = node.props ?? {};
  const name = node.typeName;
  if (name === 'Slicer' || name === 'DateRange') return filterLeaf(node);
  if (name === 'Section') {
    return {
      kind: 'heading',
      title: requiredText(p.title, OPENUI_LIMITS.maxLabelChars, 'Section.title'),
      ...(optionalText(p.subtitle, OPENUI_LIMITS.maxTextChars, 'Section.subtitle') ? { subtitle: optionalText(p.subtitle, OPENUI_LIMITS.maxTextChars, 'Section.subtitle') } : {}),
    };
  }
  const source = requiredText(p.source, 64, `${name}.source`);
  if (!SOURCE_KEY_PATTERN.test(source)) fail(`${name}.source: invalid data source key`);
  const params = sourceParams(p.params, `${name}.params`);
  const L = OPENUI_LIMITS;
  switch (name) {
    case 'SourceTable':
      return { kind: 'source', view: 'table', source, params, title: optionalText(p.caption, L.maxTextChars, 'SourceTable.caption') };
    case 'SourceChart': {
      const chartType = oneOf(p.type, PAGE_CHART_TYPES, 'bar', 'SourceChart.type');
      if (chartType === 'combo') {
        const error = comboError(params);
        if (error) fail(`SourceChart: ${error}`);
      }
      return {
        kind: 'source',
        view: 'chart',
        source,
        params,
        chartType,
        title: optionalText(p.title, L.maxTextChars, 'SourceChart.title'),
      };
    }
    case 'SourceStat':
      return {
        kind: 'source',
        view: 'stat',
        source,
        params,
        title: requiredText(p.label, L.maxLabelChars, 'SourceStat.label'),
        hint: optionalText(p.hint, L.maxTextChars, 'SourceStat.hint'),
      };
    case 'PivotTable':
      return { kind: 'source', view: 'pivot', source, params, title: optionalText(p.title, L.maxTextChars, 'PivotTable.title') };
    case 'SourceInsights':
      return { kind: 'source', view: 'insights', source, params, title: optionalText(p.title, L.maxTextChars, 'SourceInsights.title') };
    default:
      return fail(`component not allowed: ${name}`);
  }
}

/** Every source node of a tree, in document order (its index is the block id). */
export function collectSourceNodes(node: PageNode): PageSourceNode[] {
  if (node.kind === 'source') return [node];
  if (node.kind === 'stack') return node.children.flatMap(collectSourceNodes);
  return [];
}

/** Every Slicer / DateRange of a tree, in document order. */
export function collectFilterNodes(node: PageNode): PageFilterNode[] {
  if (node.kind === 'filter') return [node];
  if (node.kind === 'stack') return node.children.flatMap(collectFilterNodes);
  return [];
}

export type PageParseResult =
  | { ok: true; root: PageNode; sources: PageSourceNode[]; filters: PageFilterNode[] }
  | { ok: false; reason: string };

/** Parses a page definition with the closed page allowlist (fails closed, like the chat parser). */
export function parsePageDefinition(spec: string): PageParseResult {
  if (typeof spec !== 'string') return { ok: false, reason: 'empty definition' };
  if (spec.length > PAGE_LIMITS.maxSpecChars) return { ok: false, reason: 'definition too long' };
  const parsed = parseOpenUiWith<PageLeaf>(spec, pageParser, {
    allowed: ALLOWED_PAGE_COMPONENTS,
    leaf: sourceLeaf,
  });
  if (!parsed.ok) return parsed;
  const sources = collectSourceNodes(parsed.root);
  if (sources.length === 0) return { ok: false, reason: 'the page does not use any data source' };
  if (sources.length > PAGE_LIMITS.maxSourceNodes) return { ok: false, reason: `more than ${PAGE_LIMITS.maxSourceNodes} data components` };
  const filters = collectFilterNodes(parsed.root);
  if (filters.length > PAGE_LIMITS.maxFilterNodes) return { ok: false, reason: `more than ${PAGE_LIMITS.maxFilterNodes} filters` };
  const seen = new Set<string>();
  for (const f of filters) {
    const id = `${f.filter}:${f.dimension}`;
    if (seen.has(id)) return { ok: false, reason: `duplicated filter: ${f.dimension}` };
    seen.add(id);
  }
  return { ok: true, root: parsed.root, sources, filters };
}

export interface DefinitionCheckDeps {
  /** Keys of the data sources the OWNER may use (catalog + data_source_access). */
  allowedSourceKeys: ReadonlySet<string>;
  /** Validates the params of one source (registry schema); returns an error text or null. */
  checkParams: (sourceKey: string, params: SourceParams, view?: SourceView) => string | null;
  /** Validates a Slicer / DateRange against the page sources (declared dimensions); error text or null. */
  checkFilter?: (filter: PageFilterNode, pageSourceKeys: readonly string[]) => string | null;
}

export type DefinitionCheckResult =
  | { ok: true; root: PageNode; sourceKeys: string[] }
  | { ok: false; reason: string; status: 400 | 403 };

/**
 * Full validation used when a page is SAVED (app API and kronos MCP dashboard_save):
 * allowlist + limits + every referenced source must be allowed for the owner + params valid.
 */
export function validatePageDefinition(spec: string, deps: DefinitionCheckDeps): DefinitionCheckResult {
  const parsed = parsePageDefinition(spec);
  if (!parsed.ok) return { ok: false, reason: parsed.reason, status: 400 };
  const keys = [...new Set(parsed.sources.map((s) => s.source))];
  const denied = keys.filter((k) => !deps.allowedSourceKeys.has(k));
  if (denied.length > 0) return { ok: false, reason: `data source not allowed for the owner: ${denied.join(', ')}`, status: 403 };
  for (const node of parsed.sources) {
    const error = deps.checkParams(node.source, node.params, node.view);
    if (error) return { ok: false, reason: `${node.source}: ${error}`, status: 400 };
  }
  for (const filter of parsed.filters) {
    if (filter.source && !keys.includes(filter.source)) return { ok: false, reason: `${filter.dimension}: the filter source is not used by the page`, status: 400 };
    const error = deps.checkFilter?.(filter, keys) ?? null;
    if (error) return { ok: false, reason: `${filter.dimension}: ${error}`, status: 400 };
  }
  return { ok: true, root: parsed.root, sourceKeys: keys };
}

export function cleanTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const title = value.replace(/\s+/g, ' ').trim();
  if (!title) return null;
  return title.slice(0, PAGE_LIMITS.maxTitleChars);
}

/** Instructions for agents that write page definitions (kronos MCP dashboard_sources_list / dashboard_save). */
export function buildPagePrompt(): string {
  return pageLibrary.prompt({
    preamble:
      'You write a SynerLink personal dashboard ("Mis tableros") in OpenUI Lang. The page stores ONLY this definition: never data, never SQL, never URLs. Every data component names an approved data source and the server fills it with the data of the person who opens the page.',
    additionalRules: [
      'Only Stack, SourceTable, SourceChart, SourceStat, PivotTable, SourceInsights, Section, Slicer and DateRange are allowed.',
      'Long report-like pages: start each part with Section("Title", "subtitle") inside a Stack; SourceInsights(source, {measure, i1: "share:company", i2: "below:<measure>:company:50", i3: "top:supplier:50", i4: "range:<measure>:median:company"}, "Hallazgos clave") writes key findings from the data.',
      'Use only data sources returned by dashboard_sources_list for the owner, with their documented parameters, dimensions and measures.',
      'SourceChart needs a grouped view (for example {view: "by_month"} or {groupBy: "customer"}). Add {drill: "<hierarchy>"} to let the viewer drill down level by level.',
      'Slicer(dimension, label) and DateRange("date", label, months) are global: they filter every block whose source declares that dimension. Clicking a bar, slice or row cross-filters the other blocks.',
      'SourceStat accepts {measure, sparkline: true} to draw the monthly trend.',
      `At most ${PAGE_LIMITS.maxSourceNodes} data components and ${PAGE_LIMITS.maxFilterNodes} filters per page.`,
    ],
    examples: [
      [
        'root = Stack([kpis, chart, table])',
        'kpis = Stack([open, mine], "row")',
        'open = SourceStat("my_requests", {view: "list"}, "Solicitudes abiertas")',
        'mine = SourceStat("my_requests", {view: "list", role: "requester"}, "Radicadas por mí")',
        'chart = SourceChart("my_requests", {view: "by_process"}, "bar", "Abiertas por proceso")',
        'table = SourceTable("my_requests", {view: "list"}, "Detalle")',
      ].join('\n'),
      [
        'root = Stack([filters, kpis, byZone, drill, pivot])',
        'filters = Stack([zone, seller, dates], "row")',
        'zone = Slicer("zone", "Zona")',
        'seller = Slicer("salesperson", "Vendedor")',
        'dates = DateRange("date", "Fecha", 6)',
        'kpis = Stack([sales], "row")',
        'sales = SourceStat("olp_sales_summary", {measure: "net_sales", sparkline: true}, "Venta neta")',
        'byZone = SourceChart("olp_sales_summary", {groupBy: "zone"}, "bar", "Venta por zona")',
        'drill = SourceChart("olp_sales_summary", {drill: "sales"}, "barH", "Explorar ventas")',
        'pivot = PivotTable("olp_sales_summary", {rows: "zone", columns: "month", values: "net_sales", agg: "sum"}, "Zona por mes")',
      ].join('\n'),
    ],
  });
}
