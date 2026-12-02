import { describe, expect, it } from 'vitest';
import {
  buildTopologyTree,
  descendantIds,
  details,
  firstText,
  groupOfKind,
  isTopologyKind,
  nodeKey,
  type TopologyNode,
} from '../topology';

const node = (id: number, parentId: number | null): TopologyNode => ({
  id,
  parentId,
  kind: 'asset',
  refId: 100 + id,
  title: `N${id}`,
  subtitle: 'Servidor',
  iconKey: 'SERVIDOR',
  assetId: 100 + id,
  status: 'En uso',
  statusColor: 'green',
  details: [],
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
});

describe('kinds and helpers', () => {
  it('kinds and their group', () => {
    expect(isTopologyKind('software')).toBe(true);
    expect(isTopologyKind('provider')).toBe(false);
    expect(groupOfKind('internet')).toBe('provider');
    expect(groupOfKind('telephony')).toBe('provider');
    expect(groupOfKind('asset')).toBe('asset');
    expect(nodeKey('internet', 4)).toBe('internet:4');
  });

  it('first text and details without empty values', () => {
    expect(firstText([null, ' ', ' ETB '], 'x')).toBe('ETB');
    expect(firstText([null], 'Canal 3')).toBe('Canal 3');
    expect(details([['A', 'x'], ['B', ''], ['C', null], ['D', 0]])).toEqual([
      { label: 'A', value: 'x' },
      { label: 'D', value: '0' },
    ]);
  });
});
