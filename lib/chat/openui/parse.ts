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
import { ALLOWED_OPENUI_COMPONENTS, OPENUI_LIMITS, chatUiLibrary } from './library';

export type ChatUiTone = 'primary' | 'danger' | 'default';

export type ChatUiNode =
  | { kind: 'stack'; direction: 'row' | 'column'; children: ChatUiNode[] }
  | { kind: 'table'; caption?: string; columns: string[]; rows: string[][]; hiddenRows: number }
  | {
      kind: 'chart';
      chartType: 'bar' | 'line';
      title?: string;
      labels: string[];
      series: { name: string; values: number[] }[];
    }
  | { kind: 'stat'; label: string; value: string; hint?: string; trend?: 'up' | 'down' | 'flat' }
  | {
      kind: 'approval';
      title: string;
      description?: string;
      options: { label: string; reply: string; tone: ChatUiTone }[];
    };

export type ChatUiParseResult =
  | { ok: true; root: ChatUiNode }
  | { ok: false; reason: string };

class ChatUiPolicyError extends Error {}

function fail(reason: string): never {
  throw new ChatUiPolicyError(reason);
}

let cachedParser: ReturnType<typeof createParser> | null = null;
function parser() {
  return (cachedParser ??= createParser(chatUiLibrary.toJSONSchema(), 'Stack'));
}

function text(value: unknown, max: number, field: string): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') fail(`${field}: expected text`);
  const trimmed = value.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function requiredText(value: unknown, max: number, field: string): string {
  const out = text(value, max, field);
  if (!out) fail(`${field}: required`);
  return out;
}

function optionalText(value: unknown, max: number, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  const out = text(value, max, field);
  return out || undefined;
}

function list(value: unknown, field: string, max: number): unknown[] {
  if (!Array.isArray(value)) fail(`${field}: expected a list`);
  if (value.length > max) fail(`${field}: more than ${max} items`);
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T, field: string): T {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T;
  return fail(`${field}: unexpected value`);
}

function isElement(value: unknown): value is ElementNode {
  return typeof value === 'object' && value !== null && (value as { type?: unknown }).type === 'element';
}

function normalize(node: unknown, depth: number): ChatUiNode {
  if (!isElement(node)) fail('expected a component');
  if (!(ALLOWED_OPENUI_COMPONENTS as readonly string[]).includes(node.typeName)) {
    fail(`component not allowed: ${node.typeName}`);
  }
  if (node.partial) fail('incomplete component');
  if (node.hasDynamicProps === true) fail('dynamic props are not allowed');
  const p = node.props ?? {};
  const L = OPENUI_LIMITS;

  switch (node.typeName) {
    case 'Stack': {
      if (depth >= L.maxDepth) fail('nesting too deep');
      const children = list(p.children, 'Stack.children', L.maxChildren)
        .filter((child) => child !== null && child !== undefined)
        .map((child) => normalize(child, depth + 1));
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
    case 'Chart': {
      const labels = list(p.labels, 'Chart.labels', L.maxChartLabels).map((l, i) =>
        text(l, L.maxLabelChars, `Chart.labels[${i}]`)
      );
      const series = list(p.series, 'Chart.series', L.maxChartSeries).map((s, i) => {
        if (typeof s !== 'object' || s === null || isElement(s)) fail(`Chart.series[${i}]: expected {name, values}`);
        const raw = s as { name?: unknown; values?: unknown };
        const values = list(raw.values, `Chart.series[${i}].values`, L.maxChartLabels).map((v) => {
          if (typeof v !== 'number' || !Number.isFinite(v)) fail(`Chart.series[${i}].values: expected numbers`);
          return v;
        });
        return { name: requiredText(raw.name, L.maxLabelChars, `Chart.series[${i}].name`), values };
      });
      if (labels.length === 0 || series.length === 0) fail('Chart without data');
      return {
        kind: 'chart',
        chartType: oneOf(p.type, ['bar', 'line'] as const, 'bar', 'Chart.type'),
        title: optionalText(p.title, L.maxTextChars, 'Chart.title'),
        labels,
        series,
      };
    }
    case 'StatCard':
      return {
        kind: 'stat',
        label: requiredText(p.label, L.maxLabelChars, 'StatCard.label'),
        value: requiredText(p.value, L.maxLabelChars, 'StatCard.value'),
        hint: optionalText(p.hint, L.maxTextChars, 'StatCard.hint'),
        trend: p.trend === undefined || p.trend === null ? undefined : oneOf(p.trend, ['up', 'down', 'flat'] as const, 'flat', 'StatCard.trend'),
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
  if (source.length > OPENUI_LIMITS.maxSourceChars) return { ok: false, reason: 'block too long' };
  if (source.trim().length === 0) return { ok: false, reason: 'empty block' };
  try {
    const result = parser().parse(source);
    checkParseResult(result);
    return { ok: true, root: normalize(result.root, 0) };
  } catch (error) {
    if (error instanceof ChatUiPolicyError) return { ok: false, reason: error.message };
    return { ok: false, reason: 'parser error' };
  }
}
