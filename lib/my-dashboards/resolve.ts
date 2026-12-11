/**
 * Resolves a page tree into the closed ChatUiNode tree the chat renderer
 * draws, running every source WITH THE VIEWER's identity (pure: database, SAP
 * and audit arrive through ResolveDeps).
 *
 * Per source node:
 *   1. the source must be in the code registry and active in the catalog;
 *   2. the VIEWER (not the owner, not the agent) must be allowed to use it;
 *   3. params are re-validated (a stored definition is never trusted);
 *   4. the resolver applies its row filter with the viewer identity;
 *   5. only catalog-allowed, non-sensitive columns survive (columns.ts);
 *   6. the query is audited (who, when, source, rows, duration).
 * A node that fails becomes a `notice`; the rest of the page still renders.
 */
import { OPENUI_LIMITS } from '../chat/openui/library';
import type { ChatUiLeaf, ChatUiNode } from '../chat/openui/parse';
import { projectDataset } from './columns';
import type { PageNode, PageSourceNode } from './definition';
import { checkSourceParams, SOURCE_REGISTRY, type SourceRuntime } from './sources/registry';
import { SourceAccessError, SourceUserError, type CatalogEntry, type CellValue, type SourceDataset, type Viewer } from './types';

export interface AuditEvent {
  event: 'page_view' | 'query' | 'denied' | 'error' | 'save' | 'share' | 'rate_limited' | 'export';
  pageId: number | null;
  sourceKey: string | null;
  viewerUserId: string;
  agentCode?: string | null;
  companyId?: number | null;
  rowCount?: number | null;
  durationMs?: number | null;
  detail?: string | null;
}

export interface ResolveDeps {
  catalog: ReadonlyMap<string, CatalogEntry>;
  /** Sources the VIEWER may use (access-rules.ts). */
  allowedKeys: ReadonlySet<string>;
  runtime: SourceRuntime;
  log: (event: AuditEvent) => Promise<void>;
  pageId: number | null;
  now?: () => number;
}

const numberFormat = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
const moneyFormat = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });

function formatCell(value: CellValue, money: boolean): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return money ? moneyFormat.format(value) : numberFormat.format(value);
  return value;
}

function isMoneyColumn(key: string): boolean {
  return key === 'net_sales';
}

/** Dataset -> leaf node for the requested view (pure). */
export function datasetToLeaf(node: PageSourceNode, dataset: SourceDataset): ChatUiLeaf {
  const L = OPENUI_LIMITS;
  if (node.view === 'stat') {
    const v = dataset.summary.value;
    return {
      kind: 'stat',
      label: node.title ?? dataset.summary.label,
      value: dataset.summary.format === 'money' ? moneyFormat.format(v) : numberFormat.format(v),
      hint: node.hint,
    };
  }
  if (node.view === 'chart') {
    const groupColumn = dataset.columns.find((c) => c.key === 'group');
    const valueColumn = dataset.columns.find((c) => c.numeric && c.key !== 'group');
    if (!groupColumn || !valueColumn) {
      return {
        kind: 'notice',
        tone: 'warning',
        title: node.title ?? 'Gráfico',
        text: 'Este gráfico necesita una vista agrupada del origen de datos (por ejemplo, por mes o por proceso).',
      };
    }
    const sliced = node.chartType === 'pie' || node.chartType === 'donut' || node.chartType === 'funnel';
    const rows = dataset.rows.slice(0, sliced ? L.maxChartSlices : L.maxChartLabels);
    return {
      kind: 'chart',
      chartType: node.chartType ?? 'bar',
      title: node.title,
      labels: rows.map((r) => String(r[groupColumn.key] ?? '—').slice(0, L.maxLabelChars)),
      series: [{ name: valueColumn.label, values: rows.map((r) => Number(r[valueColumn.key] ?? 0)) }],
    };
  }
  const columns = dataset.columns.slice(0, L.maxTableColumns);
  const rows = dataset.rows
    .slice(0, L.maxTableRows)
    .map((r) => columns.map((c) => formatCell(r[c.key] ?? null, isMoneyColumn(c.key)).slice(0, L.maxCellChars)));
  const caption = node.title ?? undefined;
  return {
    kind: 'table',
    caption: dataset.truncated ? `${caption ?? 'Resultado'} (primeras ${rows.length} filas)` : caption,
    columns: columns.map((c) => c.label),
    rows,
    hiddenRows: Math.max(0, dataset.rows.length - rows.length),
  };
}

function notice(node: PageSourceNode, text: string, tone: 'info' | 'warning' = 'warning'): ChatUiLeaf {
  return { kind: 'notice', tone, title: node.title ?? 'Origen de datos', text };
}

/**
 * Runs one source node for the viewer. Throws SourceAccessError (403) when the
 * viewer may not use the source; SourceUserError for invalid params / unavailable source.
 */
export async function resolveSourceNode(viewer: Viewer, node: PageSourceNode, deps: ResolveDeps): Promise<ChatUiLeaf> {
  const entry = deps.catalog.get(node.source);
  const def = SOURCE_REGISTRY.get(node.source);
  if (!entry || !def || !entry.active || !deps.allowedKeys.has(node.source)) {
    throw new SourceAccessError(`data source not allowed: ${node.source}`);
  }
  const paramsError = checkSourceParams(node.source, node.params);
  if (paramsError) throw new SourceUserError(paramsError, 400);
  const raw = await def.run(viewer, node.params, entry, deps.runtime);
  const dataset = projectDataset({ ...raw, rows: raw.rows.slice(0, entry.maxRows) }, entry.allowedColumns);
  return datasetToLeaf(node, { ...dataset, truncated: raw.truncated || raw.rows.length > entry.maxRows });
}

async function resolveAndAudit(viewer: Viewer, node: PageSourceNode, deps: ResolveDeps): Promise<ChatUiLeaf> {
  const now = deps.now ?? Date.now;
  const started = now();
  const entry = deps.catalog.get(node.source);
  try {
    const leaf = await resolveSourceNode(viewer, node, deps);
    const rowCount = leaf.kind === 'table' ? leaf.rows.length : leaf.kind === 'chart' ? leaf.labels.length : 1;
    await deps.log({
      event: 'query',
      pageId: deps.pageId,
      sourceKey: node.source,
      viewerUserId: viewer.userId,
      companyId: entry?.companyScope === 'fixed' ? entry.companyId : null,
      rowCount,
      durationMs: now() - started,
      detail: `${node.view} ${JSON.stringify(node.params)}`.slice(0, 400),
    });
    return leaf;
  } catch (error) {
    const denied = error instanceof SourceAccessError;
    await deps.log({
      event: denied ? 'denied' : 'error',
      pageId: deps.pageId,
      sourceKey: node.source,
      viewerUserId: viewer.userId,
      durationMs: now() - started,
      detail: (error instanceof Error ? error.message : String(error)).slice(0, 400),
    });
    if (denied) return notice(node, 'No tiene permiso para ver este origen de datos. El tablero solo muestra lo que su usuario puede consultar.');
    if (error instanceof SourceUserError) {
      return notice(node, error.status === 400 ? 'Los parámetros de este origen de datos no son válidos.' : error.message);
    }
    return notice(node, 'No se pudo consultar este origen de datos en este momento.');
  }
}

/** Resolves every source node of the tree (in parallel, max 12 per page by definition.ts). */
export async function resolvePageTree(viewer: Viewer, root: PageNode, deps: ResolveDeps): Promise<ChatUiNode> {
  if (root.kind === 'source') {
    if (root.view === 'pivot') return notice(root, 'La tabla dinámica se muestra en la vista interactiva del tablero.', 'info');
    if (root.view === 'insights') return notice(root, 'Los hallazgos se muestran en la vista interactiva del tablero.', 'info');
    return resolveAndAudit(viewer, root, deps);
  }
  if (root.kind === 'filter') return { kind: 'notice', tone: 'info', title: root.label, text: 'Filtro disponible en la vista interactiva del tablero.' };
  if (root.kind === 'heading') return { kind: 'notice', tone: 'info', title: root.title, text: root.subtitle ?? '' };
  if (root.kind === 'stack') {
    // Filters are drawn by the interactive view (toolbar), not inside the static tree.
    const children = await Promise.all(root.children.filter((c) => c.kind !== 'filter').map((child) => resolvePageTree(viewer, child, deps)));
    return { kind: 'stack', direction: root.direction, children: children.length ? children : [{ kind: 'notice', tone: 'info', title: 'Filtros', text: 'Filtros del tablero.' }] };
  }
  return root;
}
