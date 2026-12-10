/**
 * "Mis tableros" policy for the kronos MCP (pure: no database).
 *
 * MIRROR of the app rules in lib/my-dashboards (definition.ts, access-rules.ts and the params
 * schemas of sources/*.ts). The MCP cannot import the app code (rootDir src, own package), so the
 * rules are repeated here and lib/my-dashboards/__tests__/mcp-parity.test.ts checks that both
 * sides accept and reject the same definitions. The app re-validates everything when a page is
 * opened (fail closed), so a drift can only make the MCP refuse, never show unauthorized data.
 */
import { createLibrary, createParser, defineComponent, type ElementNode } from '@openuidev/lang-core';
import { z as z4 } from 'zod/v4';
import { z } from 'zod';

export const PAGE_LIBRARY_VERSION = 'pages-1';
export const ALLOWED_PAGE_COMPONENTS = ['Stack', 'SourceTable', 'SourceChart', 'SourceStat'] as const;
export const PAGE_POLICY = {
  maxSpecChars: 20_000,
  maxSourceNodes: 12,
  maxDepth: 3,
  maxChildren: 12,
  maxParams: 8,
  maxParamChars: 100,
  maxTitleChars: 200,
  pagesPerOwner: 30,
  savesPerMinute: 10,
} as const;
/** Same as PAGE_CHART_TYPES in lib/my-dashboards/definition.ts. */
export const PAGE_CHART_TYPES = ['bar', 'barH', 'stacked', 'line', 'area', 'pie', 'donut', 'funnel'] as const;
export const SOURCE_KEY_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;
const PARAM_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/;

const paramValue = z4.union([z4.string(), z4.number(), z4.boolean()]);
const sourceProps = { source: z4.string(), params: z4.record(z4.string(), paramValue).optional() };
const SourceTable = defineComponent({ name: 'SourceTable', description: 'Table from an approved data source.', props: z4.object({ ...sourceProps, caption: z4.string().optional() }), component: null });
const SourceChart = defineComponent({
  name: 'SourceChart',
  description: 'Chart of a grouped view of an approved data source.',
  props: z4.object({ ...sourceProps, type: z4.enum(PAGE_CHART_TYPES).optional(), title: z4.string().optional() }),
  component: null,
});
const SourceStat = defineComponent({
  name: 'SourceStat',
  description: 'KPI card with the total of an approved data source.',
  props: z4.object({ ...sourceProps, label: z4.string(), hint: z4.string().optional() }),
  component: null,
});
const Stack = defineComponent({
  name: 'Stack',
  description: 'Layout container.',
  props: z4.object({ children: z4.array(z4.union([SourceTable.ref, SourceChart.ref, SourceStat.ref, z4.any()])), direction: z4.enum(['row', 'column']).optional() }),
  component: null,
});
const library = createLibrary({ components: [Stack, SourceTable, SourceChart, SourceStat], root: 'Stack', id: 'synerlink-pages' });

let cachedParser: ReturnType<typeof createParser> | null = null;
const parser = () => (cachedParser ??= createParser(library.toJSONSchema(), 'Stack'));

/** Params of each source (same as lib/my-dashboards/sources/*.ts). */
export const SOURCE_PARAMS: Record<string, z.ZodTypeAny> = {
  my_requests: z
    .object({
      view: z.enum(['list', 'by_process', 'by_month', 'by_status', 'by_company']).default('list'),
      role: z.enum(['any', 'requester', 'responsible']).default('any'),
      months: z.number().int().min(1).max(24).default(12),
      limit: z.number().int().min(1).max(200).default(50),
    })
    .strict(),
  olp_sales_summary: z
    .object({
      groupBy: z.enum(['month', 'customer', 'salesperson', 'product']).default('month'),
      months: z.number().int().min(1).max(12).default(6),
      limit: z.number().int().min(1).max(50).default(15),
    })
    .strict()
    .refine((p) => p.groupBy !== 'product' || p.months <= 3, { message: 'by product, at most 3 months' }),
};

export const SOURCE_PARAMS_HELP: Record<string, string> = {
  my_requests:
    'view: "list" | "by_process" | "by_month" | "by_status" | "by_company" (default "list"); role: "any" | "requester" | "responsible"; months: 1-24 (default 12); limit: 1-200 (default 50).',
  olp_sales_summary:
    'groupBy: "month" | "customer" | "salesperson" | "product" (default "month"); months: 1-12 (default 6; product at most 3); limit: 1-50 top rows (default 15).',
};

class PolicyError extends Error {}
const fail = (reason: string): never => {
  throw new PolicyError(reason);
};

export interface SourceRef {
  source: string;
  params: Record<string, string | number | boolean>;
}

function isElement(v: unknown): v is ElementNode {
  return typeof v === 'object' && v !== null && (v as { type?: unknown }).type === 'element';
}

function walk(node: unknown, depth: number, out: SourceRef[]): void {
  if (!isElement(node)) fail('expected a component');
  const el = node as ElementNode;
  if (!(ALLOWED_PAGE_COMPONENTS as readonly string[]).includes(el.typeName)) fail(`component not allowed: ${el.typeName}`);
  if (el.partial) fail('incomplete component');
  if (el.hasDynamicProps === true) fail('dynamic props are not allowed');
  const p = (el.props ?? {}) as Record<string, unknown>;
  if (el.typeName === 'Stack') {
    if (depth >= PAGE_POLICY.maxDepth) fail('nesting too deep');
    if (!Array.isArray(p.children)) fail('Stack.children: expected a list');
    const children = (p.children as unknown[]).filter((c) => c !== null && c !== undefined);
    if (children.length === 0) fail('empty Stack');
    if (children.length > PAGE_POLICY.maxChildren) fail('Stack.children: too many items');
    if (p.direction !== undefined && p.direction !== null && p.direction !== 'row' && p.direction !== 'column') fail('Stack.direction: unexpected value');
    for (const c of children) walk(c, depth + 1, out);
    return;
  }
  const source = typeof p.source === 'string' ? p.source.trim() : '';
  if (!SOURCE_KEY_PATTERN.test(source)) fail(`${el.typeName}.source: invalid data source key`);
  const params: Record<string, string | number | boolean> = {};
  if (p.params !== undefined && p.params !== null) {
    if (typeof p.params !== 'object' || Array.isArray(p.params) || isElement(p.params)) fail(`${el.typeName}.params: expected {key: value}`);
    const entries = Object.entries(p.params as Record<string, unknown>);
    if (entries.length > PAGE_POLICY.maxParams) fail(`${el.typeName}.params: too many parameters`);
    for (const [k, v] of entries) {
      if (!PARAM_KEY_PATTERN.test(k)) fail(`${el.typeName}.params: invalid parameter name`);
      if (typeof v === 'string') {
        if (v.length > PAGE_POLICY.maxParamChars) fail(`${el.typeName}.params.${k}: too long`);
        params[k] = v.trim();
      } else if ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean') params[k] = v;
      else fail(`${el.typeName}.params.${k}: only text, numbers or true/false`);
    }
  }
  if (el.typeName === 'SourceStat' && (typeof p.label !== 'string' || !p.label.trim())) fail('SourceStat.label: required');
  if (el.typeName === 'SourceChart' && p.type !== undefined && p.type !== null && !(PAGE_CHART_TYPES as readonly unknown[]).includes(p.type)) fail('SourceChart.type: unexpected value');
  out.push({ source, params });
}

export type PolicyResult = { ok: true; sourceKeys: string[] } | { ok: false; reason: string; status: 400 | 403 };

/** Allowlist + limits + sources allowed for the OWNER + params. Same contract as validatePageDefinition in the app. */
export function checkPageDefinition(spec: string, allowedSourceKeys: ReadonlySet<string>): PolicyResult {
  if (typeof spec !== 'string' || !spec.trim()) return { ok: false, reason: 'empty definition', status: 400 };
  if (spec.length > PAGE_POLICY.maxSpecChars) return { ok: false, reason: 'definition too long', status: 400 };
  const refs: SourceRef[] = [];
  try {
    const r = parser().parse(spec);
    if (r.meta.errors.length > 0) fail(`invalid block: ${r.meta.errors[0]?.code ?? 'error'}`);
    if (r.meta.incomplete) fail('incomplete block');
    if (r.meta.unresolved.length > 0) fail('unresolved references');
    if (r.queryStatements.length > 0 || r.mutationStatements.length > 0) fail('Query/Mutation are not allowed');
    if (Object.keys(r.stateDeclarations ?? {}).length > 0) fail('$variables are not allowed');
    if (r.rootExpression) fail('dynamic root is not allowed');
    if (!r.root) fail('no root');
    walk(r.root, 0, refs);
  } catch (error) {
    return { ok: false, reason: error instanceof PolicyError ? error.message : 'parser error', status: 400 };
  }
  if (refs.length === 0) return { ok: false, reason: 'the page does not use any data source', status: 400 };
  if (refs.length > PAGE_POLICY.maxSourceNodes) return { ok: false, reason: `more than ${PAGE_POLICY.maxSourceNodes} data components`, status: 400 };
  const keys = [...new Set(refs.map((r) => r.source))];
  const denied = keys.filter((k) => !allowedSourceKeys.has(k));
  if (denied.length > 0) return { ok: false, reason: `data source not allowed for the owner: ${denied.join(', ')}`, status: 403 };
  for (const ref of refs) {
    const schema = SOURCE_PARAMS[ref.source];
    if (!schema) return { ok: false, reason: `${ref.source}: unknown data source`, status: 400 };
    if (!schema.safeParse(ref.params).success) return { ok: false, reason: `${ref.source}: invalid parameters`, status: 400 };
  }
  return { ok: true, sourceKeys: keys };
}

/** Same rule as lib/my-dashboards/access-rules.ts. */
export interface AccessRuleRow {
  id_data_source: number;
  id_company: number | null;
  id_department: number | null;
  id_subprocess: number | null;
  user_role: string | null;
  id_user: string | null;
}
export interface CatalogRow {
  id_data_source: number;
  source_key: string;
  label: string;
  description: string | null;
  owner_area: string;
  company_scope: string;
  id_company: number | null;
  active: boolean;
}
export interface OwnerFacts {
  userId: string;
  role: string | null;
  companyIds: number[];
  departmentIds: number[];
  subprocesses: Array<{ companyId: number; subprocessId: number }>;
}

export function ruleMatches(rule: AccessRuleRow, f: OwnerFacts): boolean {
  if (rule.id_user !== null && rule.id_user !== f.userId) return false;
  if (rule.user_role !== null && rule.user_role.trim().toLowerCase() !== (f.role ?? '').trim().toLowerCase()) return false;
  if (rule.id_company !== null && !f.companyIds.includes(rule.id_company)) return false;
  if (rule.id_department !== null && !f.departmentIds.includes(rule.id_department)) return false;
  if (rule.id_subprocess !== null && !f.subprocesses.some((s) => s.subprocessId === rule.id_subprocess && (rule.id_company === null || s.companyId === rule.id_company))) return false;
  return true;
}

export function allowedSources(catalog: readonly CatalogRow[], rules: readonly AccessRuleRow[], f: OwnerFacts): CatalogRow[] {
  return catalog.filter((c) => {
    if (!c.active || !SOURCE_PARAMS[c.source_key]) return false;
    if (c.company_scope === 'fixed') {
      if (c.id_company === null || !f.companyIds.includes(c.id_company)) return false;
    } else if (f.companyIds.length === 0) return false;
    return rules.some((r) => r.id_data_source === c.id_data_source && ruleMatches(r, f));
  });
}

export function cleanTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const t = value.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, PAGE_POLICY.maxTitleChars) : null;
}

/** Short guide for the agent (returned by dashboard_sources_list). */
export function pageGuide(): string {
  return [
    'Write the page in OpenUI Lang. Allowed components: Stack([children], "row"|"column"), SourceTable(source, params, caption), SourceChart(source, params, "bar"|"barH"|"stacked"|"line"|"area"|"pie"|"donut"|"funnel", title), SourceStat(source, params, label, hint).',
    'The page stores only this definition: never data, SQL or URLs. The server fills every component with the data of the person who opens the page.',
    `Use only the sources listed for the owner. SourceChart needs a grouped view. At most ${PAGE_POLICY.maxSourceNodes} data components and ${PAGE_POLICY.maxDepth} levels of Stack.`,
    'Example:',
    'root = Stack([kpis, chart, table])',
    'kpis = Stack([open], "row")',
    'open = SourceStat("my_requests", {view: "list"}, "Solicitudes abiertas")',
    'chart = SourceChart("my_requests", {view: "by_process"}, "bar", "Abiertas por proceso")',
    'table = SourceTable("my_requests", {view: "list"}, "Detalle")',
  ].join('\n');
}
