/**
 * Dashboard TI - network topology per company (table it_topology_node): each
 * node is an asset of the company, optionally connected to a parent node.
 * Pure helpers to turn the flat rows into a tree.
 */

export interface TopologyNode {
  id: number;
  parentId: number | null;
  assetId: number;
  name: string | null;
  label: string | null;
  serial: string | null;
  model: string | null;
  type: string | null;
  subtype: string | null;
  status: string | null;
  user: string | null;
  site: string | null;
}

export interface TopologyTreeNode extends TopologyNode {
  children: TopologyTreeNode[];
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
export function descendantIds(nodes: TopologyNode[], rootId: number): number[] {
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

/** Short text under the icon: asset name, or label / serial when it has no name. */
export function nodeCaption(n: Pick<TopologyNode, 'name' | 'label' | 'serial' | 'assetId'>): string {
  return (n.name ?? '').trim() || (n.label ?? '').trim() || (n.serial ?? '').trim() || `Activo ${n.assetId}`;
}
