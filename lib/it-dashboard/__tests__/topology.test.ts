import { describe, expect, it } from 'vitest';
import { buildTopologyTree, descendantIds, nodeCaption, type TopologyNode } from '../topology';

const node = (id: number, parentId: number | null, name: string | null = `N${id}`): TopologyNode => ({
  id,
  parentId,
  assetId: 100 + id,
  name,
  label: null,
  serial: null,
  model: null,
  type: 'SERVIDOR',
  subtype: null,
  status: 'En uso',
  user: null,
  site: null,
});

describe('topology tree', () => {
  const nodes = [node(3, 1), node(1, null), node(2, 1), node(4, 2), node(5, null), node(6, 99)];

  it('nests children under their parent, keeps id order, orphans become roots', () => {
    const tree = buildTopologyTree(nodes);
    expect(tree.map((n) => n.id)).toEqual([1, 5, 6]);
    expect(tree[0].children.map((n) => n.id)).toEqual([2, 3]);
    expect(tree[0].children[0].children.map((n) => n.id)).toEqual([4]);
  });

  it('descendants of a node, including itself', () => {
    expect(descendantIds(nodes, 1).sort()).toEqual([1, 2, 3, 4]);
    expect(descendantIds(nodes, 5)).toEqual([5]);
  });

  it('caption falls back to label, serial and id', () => {
    expect(nodeCaption({ name: ' SRV-01 ', label: null, serial: null, assetId: 1 })).toBe('SRV-01');
    expect(nodeCaption({ name: null, label: 'TI-0001', serial: null, assetId: 1 })).toBe('TI-0001');
    expect(nodeCaption({ name: '', label: '', serial: '', assetId: 7 })).toBe('Activo 7');
  });
});
