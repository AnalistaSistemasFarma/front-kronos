/**
 * Parses one ```openui block and turns it into a CLOSED, normalized tree that
 * the React renderer can draw without trusting the model output.
 *
 * Policy (fails closed — any violation returns `ok: false` and the message
 * shows the block as plain source):
 *
 *   - parser errors, incomplete input or no root;
 *   - Query/Mutation statements, `$state` declarations or a dynamic root
 *     (no data binding from chat; data comes inside the block as literals);
 *   - any component outside ALLOWED_OPENUI_COMPONENTS;
 *   - any prop that is still an expression (hasDynamicProps) or has the wrong type;
 *   - size limits in OPENUI_LIMITS (rows, columns, series, nesting…).
 *
 * Strings are only ever rendered as React text (never HTML), so no further
 * escaping is needed; they are still trimmed and capped in length.
 */
import { createParser, type ElementNode, type ParseResult } from '@openuidev/lang-core';
import {
  ALLOWED_OPENUI_COMPONENTS,
  CHART_TYPES,
  OPENUI_LIMITS,
  SINGLE_SERIES_CHART_TYPES,
  chatUiLibrary,
  type ChartKind,
} from './library';

export type ChatUiTone = 'primary' | 'danger' | 'default';

/** Number formatting of a chart (see lib/chat/openui/format.ts). */
export interface ChartFormat {
  unit?: string;
  currency?: boolean;
  decimals?: number;
  /** combo: unit of the secondary axis. */
  rightUnit?: string;
}

/**
 * Leaf nodes the renderer can draw. `notice` is never produced by the chat
 * parser: the dashboard resolver (lib/my-dashboards) uses it for a data source
 * the viewer may not read or that failed.
 */
export type ChatUiLeaf =
  | { kind: 'table'; caption?: string; columns: string[]; rows: string[][]; hiddenRows: number }
  | {
      kind: 'chart';
      chartType: ChartKind;
      title?: string;
      labels: string[];
      series: { name: string; values: number[] }[];
      format?: ChartFormat;
      /** gauge: goal (100 %) and end of the scale. */
      target?: number;
      max?: number;
    }
  | {
      kind: 'stat';
      label: string;
      value: string;
      hint?: string;
      trend?: 'up' | 'down' | 'flat';
      sparkline?: number[];
    }
  | {
      kind: 'approval';
      title: string;
      description?: string;
      options: { label: string; reply: string; tone: ChatUiTone }[];
    }
  | { kind: 'notice'; tone: 'info' | 'warning'; title: string; text: string };

/** A normalized tree whose leaves are ChatUiLeaf or an extension node X (see parseOpenUiWith). */
export type ChatUiNodeOf<X> = { kind: 'stack'; direction: 'row' | 'column'; children: ChatUiNodeOf<X>[] } | ChatUiLeaf | X;

export type ChatUiNode = ChatUiNodeOf<never>;

export type ChatUiParseResult =
  | { ok: true; root: ChatUiNode }
  | { ok: false; reason: string };

export class ChatUiPolicyError extends Error {}

export function fail(reason: string): never {
  throw new ChatUiPolicyError(reason);
}

let cachedParser: ReturnType<typeof createParser> | null = null;
function parser() {
  return (cachedParser ??= createParser(chatUiLibrary.toJSONSchema(), 'Stack'));
}

export function text(value: unknown, max: number, field: string): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') fail(`${field}: expected text`);
  const trimmed = value.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

export function requiredText(value: unknown, max: number, field: string): string {
  const out = text(value, max, field);
  if (!out) fail(`${field}: required`);
  return out;
}

export function optionalText(value: unknown, max: number, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  const out = text(value, max, field);
  return out || undefined;
}

export function list(value: unknown, field: string, max: number): unknown[] {
  if (!Array.isArray(value)) fail(`${field}: expected a list`);
  if (value.length > max) fail(`${field}: more than ${max} items`);
  return value;
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T, field: string): T {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T;
  return fail(`${field}: unexpected value`);
}

export function isElement(value: unknown): value is ElementNode {
  return typeof value === 'object' && value !== null && (value as { type?: unknown }).type === 'element';
}

/**
 * How a caller extends the closed allowlist (lib/my-dashboards adds the
 * Source* components). `allowed` REPLACES the chat allowlist; `leaf` normalizes
 * the extra components and must fail() on anything unexpected.
 */
export interface OpenUiExtension<X> {
  allowed: readonly string[];
  leaf: (node: ElementNode) => X;
}

function finiteNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${field}: expected numbers`);
  return value as number;
}

function optionalNumber(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  return finiteNumber(value, field);
}

function sparkline(value: unknown): number[] | undefined {
  if (value === undefined || value === null) return undefined;
  const points = list(value, 'StatCard.sparkline', OPENUI_LIMITS.maxSparklinePoints).map((v) =>
    finiteNumber(v, 'StatCard.sparkline')
  );
  return points.length >= 2 ? points : undefined;
}

function chartFormat(value: unknown): { format?: ChartFormat; target?: number; max?: number } {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value) || isElement(value)) fail('Chart.options: expected {key: value}');
  const raw = value as Record<string, unknown>;
  const L = OPENUI_LIMITS;
  const format: ChartFormat = {};
  const unit = optionalText(raw.unit, L.maxUnitChars, 'Chart.options.unit');
  if (unit) format.unit = unit;
  const rightUnit = optionalText(raw.rightUnit, L.maxUnitChars, 'Chart.options.rightUnit');
  if (rightUnit) format.rightUnit = rightUnit;
  if (raw.currency !== undefined && raw.currency !== null) {
    if (typeof raw.currency !== 'boolean') fail('Chart.options.currency: expected true or false');
    if (raw.currency) format.currency = true;
  }
  const decimals = optionalNumber(raw.decimals, 'Chart.options.decimals');
  if (decimals !== undefined) format.decimals = Math.min(L.maxDecimals, Math.max(0, Math.round(decimals)));
  const target = optionalNumber(raw.target, 'Chart.options.target');
  const max = optionalNumber(raw.max, 'Chart.options.max');
  return { format: Object.keys(format).length > 0 ? format : undefined, target, max };
}

/** Normalizes a Chart node; the limits depend on the chart type. */
function normalizeChart(p: Record<string, unknown>): ChatUiLeaf {
  const L = OPENUI_LIMITS;
  const chartType = oneOf(p.type, CHART_TYPES, 'bar', 'Chart.type');
  const single = SINGLE_SERIES_CHART_TYPES.includes(chartType);
  const maxLabels = chartType === 'pie' || chartType === 'donut' || chartType === 'funnel' ? L.maxChartSlices : L.maxChartLabels;
  const maxSeries = chartType === 'heatmap' ? L.maxHeatmapRows : L.maxChartSeries;
  const labels = list(p.labels ?? [], 'Chart.labels', maxLabels).map((l, i) => text(l, L.maxLabelChars, `Chart.labels[${i}]`));
  let series = list(p.series, 'Chart.series', maxSeries).map((s, i) => {
    if (typeof s !== 'object' || s === null || isElement(s)) fail(`Chart.series[${i}]: expected {name, values}`);
    const raw = s as { name?: unknown; values?: unknown };
    const values = list(raw.values, `Chart.series[${i}].values`, L.maxChartLabels).map((v) =>
      finiteNumber(v, `Chart.series[${i}].values`)
    );
    return { name: requiredText(raw.name, L.maxLabelChars, `Chart.series[${i}].name`), values };
  });
  if (single) series = series.slice(0, 1);
  if (series.length === 0 || series.every((s) => s.values.length === 0)) fail('Chart without data');
  if (chartType !== 'gauge' && labels.length === 0) fail('Chart without data');
  if (chartType === 'pie' || chartType === 'donut' || chartType === 'funnel') {
    if (series[0].values.some((v) => v < 0)) fail(`Chart.${chartType}: values must not be negative`);
  }
  if (chartType === 'combo' && series.length < 2) fail('Chart.combo: needs at least two series (bars + line)');
  if (chartType === 'heatmap') {
    const cells = labels.length * series.length;
    if (cells > L.maxHeatmapCells) fail(`Chart.heatmap: more than ${L.maxHeatmapCells} cells`);
  }
  const { format, target, max } = chartFormat(p.options);
  if (chartType === 'gauge') {
    const value = series[0].values[0];
    const end = max ?? Math.max(target ?? 0, value);
    if (target === undefined && max === undefined) fail('Chart.gauge: needs options.target or options.max');
    if (!(end > 0)) fail('Chart.gauge: the scale must be greater than zero');
  }
  return {
    kind: 'chart',
    chartType,
    title: optionalText(p.title, L.maxTextChars, 'Chart.title'),
    labels,
    series,
    ...(format ? { format } : {}),
    ...(chartType === 'gauge' ? { target, max } : {}),
  };
}

function normalize<X>(node: unknown, depth: number, ext?: OpenUiExtension<X>): ChatUiNodeOf<X> {
  if (!isElement(node)) fail('expected a component');
  const allowed: readonly string[] = ext?.allowed ?? ALLOWED_OPENUI_COMPONENTS;
  if (!allowed.includes(node.typeName)) {
    fail(`component not allowed: ${node.typeName}`);
  }
  if (node.partial) fail('incomplete component');
  if (node.hasDynamicProps === true) fail('dynamic props are not allowed');
  const p = node.props ?? {};
  const L = OPENUI_LIMITS;

  if (ext && node.typeName !== 'Stack' && !(ALLOWED_OPENUI_COMPONENTS as readonly string[]).includes(node.typeName)) {
    return ext.leaf(node);
  }

  switch (node.typeName) {
    case 'Stack': {
      if (depth >= L.maxDepth) fail('nesting too deep');
      const children = list(p.children, 'Stack.children', L.maxChildren)
        .filter((child) => child !== null && child !== undefined)
        .map((child) => normalize(child, depth + 1, ext));
      if (children.length === 0) fail('empty Stack');
      return { kind: 'stack', direction: oneOf(p.direction, ['row', 'column'] as const, 'column', 'Stack.direction'), children };
    }
    case 'DataTable': {
      const columns = list(p.columns, 'DataTable.columns', L.maxTableColumns).map((c, i) =>
        requiredText(c, L.maxLabelChars, `DataTable.columns[${i}]`)
      );
      if (columns.length === 0) fail('DataTable without columns');
      const allRows = list(p.rows, 'DataTable.rows', Number.MAX_SAFE_INTEGER);
      const rows = allRows.slice(0, L.maxTableRows).map((row, r) => {
        const cells = list(row, `DataTable.rows[${r}]`, L.maxTableColumns).map((c) =>
          text(c, L.maxCellChars, `DataTable.rows[${r}]`)
        );
        // Pad/cut to the header so a ragged row never breaks the layout.
        return columns.map((_, i) => cells[i] ?? '');
      });
      return {
        kind: 'table',
        caption: optionalText(p.caption, L.maxTextChars, 'DataTable.caption'),
        columns,
        rows,
        hiddenRows: Math.max(0, allRows.length - rows.length),
      };
    }
    case 'Chart':
      return normalizeChart(p);
    case 'StatCard':
      return {
        kind: 'stat',
        label: requiredText(p.label, L.maxLabelChars, 'StatCard.label'),
        value: requiredText(p.value, L.maxLabelChars, 'StatCard.value'),
        hint: optionalText(p.hint, L.maxTextChars, 'StatCard.hint'),
        trend: p.trend === undefined || p.trend === null ? undefined : oneOf(p.trend, ['up', 'down', 'flat'] as const, 'flat', 'StatCard.trend'),
        sparkline: sparkline(p.sparkline),
      };
    case 'ApprovalCard': {
      const options = list(p.options, 'ApprovalCard.options', L.maxApprovalOptions).map((o, i) => {
        if (typeof o !== 'object' || o === null || isElement(o)) fail(`ApprovalCard.options[${i}]: expected {label, reply}`);
        const raw = o as { label?: unknown; reply?: unknown; tone?: unknown };
        return {
          label: requiredText(raw.label, L.maxLabelChars, `ApprovalCard.options[${i}].label`),
          reply: requiredText(raw.reply, L.maxReplyChars, `ApprovalCard.options[${i}].reply`),
          tone: oneOf(raw.tone, ['primary', 'danger', 'default'] as const, 'default', `ApprovalCard.options[${i}].tone`),
        };
      });
      if (options.length === 0) fail('ApprovalCard without options');
      return {
        kind: 'approval',
        title: requiredText(p.title, L.maxTextChars, 'ApprovalCard.title'),
        description: optionalText(p.description, L.maxTextChars, 'ApprovalCard.description'),
        options,
      };
    }
    default:
      return fail(`component not allowed: ${node.typeName}`);
  }
}

/** Checks the raw parser result against the chat policy (no data binding, no errors). */
function checkParseResult(result: ParseResult): void {
  if (result.meta.errors.length > 0) fail(`invalid block: ${result.meta.errors[0].code}`);
  if (result.meta.incomplete) fail('incomplete block');
  if (result.meta.unresolved.length > 0) fail('unresolved references');
  if (result.queryStatements.length > 0 || result.mutationStatements.length > 0) fail('Query/Mutation are not allowed');
  if (Object.keys(result.stateDeclarations ?? {}).length > 0) fail('$variables are not allowed');
  if (result.rootExpression) fail('dynamic root is not allowed');
  if (!result.root) fail('no root');
}

export function parseChatUi(source: string): ChatUiParseResult {
  return parseOpenUiWith<never>(source, parser);
}

/**
 * Same policy as parseChatUi with another parser (library) and an optional
 * extension of the allowlist. Used by «Mis tableros» (lib/my-dashboards/definition.ts).
 */
export function parseOpenUiWith<X>(
  source: string,
  getParser: () => ReturnType<typeof createParser>,
  ext?: OpenUiExtension<X>
): { ok: true; root: ChatUiNodeOf<X> } | { ok: false; reason: string } {
  if (source.length > OPENUI_LIMITS.maxSourceChars) return { ok: false, reason: 'block too long' };
  if (source.trim().length === 0) return { ok: false, reason: 'empty block' };
  try {
    const result = getParser().parse(source);
    checkParseResult(result);
    return { ok: true, root: normalize(result.root, 0, ext) };
  } catch (error) {
    if (error instanceof ChatUiPolicyError) return { ok: false, reason: error.message };
    return { ok: false, reason: 'parser error' };
  }
}
