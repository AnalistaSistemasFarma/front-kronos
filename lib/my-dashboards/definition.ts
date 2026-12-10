/**
 * "Mis tableros" (personal generated dashboards, pilot 2026-12-10).
 *
 * A page is ONLY a definition written in OpenUI Lang. It never carries data or
 * SQL: every data component references an approved data source by key
 * (`data_source.source_key`) plus a few typed parameters, and the server
 * resolves it live with the VIEWER's identity (./resolve.ts).
 *
 * Page allowlist (closed): Stack, SourceTable, SourceChart, SourceStat.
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

/**
 * Chart kinds a SourceChart may use: the ones that draw a grouped view (one value per group).
 * combo, gauge and heatmap need more than one series or a target, so they stay chat-only.
 */
export const PAGE_CHART_TYPES = ['bar', 'barH', 'stacked', 'line', 'area', 'pie', 'donut', 'funnel'] as const;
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
export const PAGE_LIBRARY_VERSION = 'pages-1';

export const PAGE_LIMITS = {
  /** Characters of one page definition (the column allows 50.000; the parser caps it lower). */
  maxSpecChars: OPENUI_LIMITS.maxSourceChars,
  /** Source components in one page (each one is a live query when the page opens). */
  maxSourceNodes: 12,
  /** Keys in the params object of one source component. */
  maxParams: 8,
  maxParamChars: 100,
  maxTitleChars: 200,
} as const;

export const SOURCE_KEY_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;
export const PARAM_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/;

export type SourceParamValue = string | number | boolean;
export type SourceParams = Record<string, SourceParamValue>;

export type SourceView = 'table' | 'chart' | 'stat';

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

export type PageNode = ChatUiNodeOf<PageSourceNode>;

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
    'Chart of a GROUPED view of an approved data source (e.g. {view: "by_month"}). Types: "bar", "barH" (horizontal, rankings), "stacked", "line", "area", "pie", "donut" (share of the total) and "funnel".',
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

export const PageStack = defineComponent({
  name: 'Stack',
  description: 'Layout container that places its children in a column (default) or a row.',
  props: z.object({
    children: z.array(z.union([SourceTable.ref, SourceChart.ref, SourceStat.ref, z.any()])),
    direction: z.enum(['row', 'column']).optional(),
  }),
  component: null,
});

export const ALLOWED_PAGE_COMPONENTS = ['Stack', 'SourceTable', 'SourceChart', 'SourceStat'] as const;

export const pageLibrary = createLibrary({
  components: [PageStack, SourceTable, SourceChart, SourceStat],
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

function sourceLeaf(node: ElementNode): PageSourceNode {
  const p = node.props ?? {};
  const name = node.typeName;
  const source = requiredText(p.source, 64, `${name}.source`);
  if (!SOURCE_KEY_PATTERN.test(source)) fail(`${name}.source: invalid data source key`);
  const params = sourceParams(p.params, `${name}.params`);
  const L = OPENUI_LIMITS;
  switch (name) {
    case 'SourceTable':
      return { kind: 'source', view: 'table', source, params, title: optionalText(p.caption, L.maxTextChars, 'SourceTable.caption') };
    case 'SourceChart':
      return {
        kind: 'source',
        view: 'chart',
        source,
        params,
        chartType: oneOf(p.type, PAGE_CHART_TYPES, 'bar', 'SourceChart.type'),
        title: optionalText(p.title, L.maxTextChars, 'SourceChart.title'),
      };
    case 'SourceStat':
      return {
        kind: 'source',
        view: 'stat',
        source,
        params,
        title: requiredText(p.label, L.maxLabelChars, 'SourceStat.label'),
        hint: optionalText(p.hint, L.maxTextChars, 'SourceStat.hint'),
      };
    default:
      return fail(`component not allowed: ${name}`);
  }
}

/** Every source node of a tree, in document order. */
export function collectSourceNodes(node: PageNode): PageSourceNode[] {
  if (node.kind === 'source') return [node];
  if (node.kind === 'stack') return node.children.flatMap(collectSourceNodes);
  return [];
}

export type PageParseResult = { ok: true; root: PageNode; sources: PageSourceNode[] } | { ok: false; reason: string };

/** Parses a page definition with the closed page allowlist (fails closed, like the chat parser). */
export function parsePageDefinition(spec: string): PageParseResult {
  if (typeof spec !== 'string') return { ok: false, reason: 'empty definition' };
  if (spec.length > PAGE_LIMITS.maxSpecChars) return { ok: false, reason: 'definition too long' };
  const parsed = parseOpenUiWith<PageSourceNode>(spec, pageParser, {
    allowed: ALLOWED_PAGE_COMPONENTS,
    leaf: sourceLeaf,
  });
  if (!parsed.ok) return parsed;
  const sources = collectSourceNodes(parsed.root);
  if (sources.length === 0) return { ok: false, reason: 'the page does not use any data source' };
  if (sources.length > PAGE_LIMITS.maxSourceNodes) return { ok: false, reason: `more than ${PAGE_LIMITS.maxSourceNodes} data components` };
  return { ok: true, root: parsed.root, sources };
}

export interface DefinitionCheckDeps {
  /** Keys of the data sources the OWNER may use (catalog + data_source_access). */
  allowedSourceKeys: ReadonlySet<string>;
  /** Validates the params of one source (registry schema); returns an error text or null. */
  checkParams: (sourceKey: string, params: SourceParams) => string | null;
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
    const error = deps.checkParams(node.source, node.params);
    if (error) return { ok: false, reason: `${node.source}: ${error}`, status: 400 };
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
      'Only Stack, SourceTable, SourceChart and SourceStat are allowed.',
      'Use only data sources returned by dashboard_sources_list for the owner, with their documented parameters.',
      'SourceChart needs a grouped view (for example {view: "by_month"} or {groupBy: "customer"}).',
      `At most ${PAGE_LIMITS.maxSourceNodes} data components per page.`,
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
    ],
  });
}
