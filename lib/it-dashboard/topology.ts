/**
 * Dashboard TI - network topology per company (table it_topology_node). A node
 * points to an asset, a software / certificate / domain record or a provider
 * (internet channel or telephone service), optionally connected to a parent.
 * Pure helpers.
 */

export const TOPOLOGY_KINDS = ['asset', 'software', 'internet', 'telephony'] as const;
export type TopologyKind = (typeof TOPOLOGY_KINDS)[number];

/** The three groups shown when adding an element. */
export const TOPOLOGY_GROUPS = [
  { value: 'asset', label: 'Hardware' },
  { value: 'software', label: 'Software' },
  { value: 'provider', label: 'Proveedores' },
] as const;
export type TopologyGroup = (typeof TOPOLOGY_GROUPS)[number]['value'];

export const isTopologyKind = (v: unknown): v is TopologyKind =>
  typeof v === 'string' && (TOPOLOGY_KINDS as readonly string[]).includes(v);

export const groupOfKind = (kind: TopologyKind): TopologyGroup =>
  kind === 'internet' || kind === 'telephony' ? 'provider' : kind;

export interface TopologyDetail {
  label: string;
  value: string;
}

export interface TopologyNode {
  id: number;
  parentId: number | null;
  kind: TopologyKind;
  refId: number;
  /** Main text under the icon. */
  title: string;
  /** Second line: asset type, «Certificado», «Internet · ETB»… */
  subtitle: string;
  /** Text used to choose the icon (asset type, software kind, internet / telephony). */
  iconKey: string;
  /** Asset id when the node is an asset (for its photo). */
  assetId: number | null;
  /** Status text and Mantine color for the badge (may be empty). */
  status: string;
  statusColor: string;
  details: TopologyDetail[];
}

export interface TopologyTreeNode extends TopologyNode {
  children: TopologyTreeNode[];
}

/** Item that can be added (from GET ?options=…). */
export interface TopologyOption {
  kind: TopologyKind;
  refId: number;
  label: string;
  group: string;
}

/** Builds the tree; nodes whose parent is missing become roots. Order is kept (by id). */
export function buildTopologyTree(nodes: TopologyNode[]): TopologyTreeNode[] {
  const byId = new Map<number, TopologyTreeNode>();
  for (const n of [...nodes].sort((a, b) => a.id - b.id)) byId.set(n.id, { ...n, children: [] });
  const roots: TopologyTreeNode[] = [];
  for (const n of byId.values()) {
    const parent = n.parentId != null ? byId.get(n.parentId) : undefined;
    if (parent && parent.id !== n.id) parent.children.push(n);
    else roots.push(n);
  }
  return roots;
}

/** Ids of a node and all its descendants (used to warn before removing). */
export function descendantIds(nodes: Array<Pick<TopologyNode, 'id' | 'parentId'>>, rootId: number): number[] {
  const children = new Map<number, number[]>();
  for (const n of nodes) {
    if (n.parentId == null) continue;
    children.set(n.parentId, [...(children.get(n.parentId) ?? []), n.id]);
  }
  const out: number[] = [];
  const stack = [rootId];
  const seen = new Set<number>();
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    stack.push(...(children.get(id) ?? []));
  }
  return out;
}

/** «kind:refId» key, to know what is already in the topology. */
export const nodeKey = (kind: TopologyKind, refId: number) => `${kind}:${refId}`;

/** First non-empty text, or the fallback. */
export function firstText(values: Array<string | null | undefined>, fallback: string): string {
  for (const v of values) {
    const t = (v ?? '').trim();
    if (t) return t;
  }
  return fallback;
}

/** Detail rows without empty values. */
export function details(rows: Array<[string, string | number | null | undefined]>): TopologyDetail[] {
  return rows
    .map(([label, value]) => ({ label, value: value == null ? '' : String(value).trim() }))
    .filter((r) => r.value !== '');
}
