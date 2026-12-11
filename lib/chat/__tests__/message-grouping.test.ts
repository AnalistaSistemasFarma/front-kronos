import { describe, expect, it } from 'vitest';
import { GROUP_GAP_MS, groupPositions, type GroupableMessage } from '../message-grouping';

const t0 = Date.parse('2026-12-04T22:30:00Z');
const at = (s: number) => new Date(t0 + s * 1000).toISOString();
const agent = (s: number, id = 7): GroupableMessage => ({ role: 'agent', createdAt: at(s), author: { kind: 'agent', id } });
const user = (s: number): GroupableMessage => ({ role: 'user', createdAt: at(s), author: { kind: 'user', id: 'u1' } });

describe('groupPositions', () => {
  it('progress bubble + answer of the same agent form one group', () => {
    expect(groupPositions([user(0), agent(2), agent(30), agent(40)])).toEqual(['single', 'first', 'middle', 'last']);
  });
  it('another author, a system line or a long pause breaks the group', () => {
    expect(groupPositions([agent(0), agent(5, 8)])).toEqual(['single', 'single']);
    expect(groupPositions([agent(0), { role: 'system', createdAt: at(1) }, agent(2)])).toEqual(['single', 'single', 'single']);
    expect(groupPositions([agent(0), agent(GROUP_GAP_MS / 1000 + 1)])).toEqual(['single', 'single']);
  });
  it('without author payload the role decides (direct thread)', () => {
    expect(groupPositions([{ role: 'agent', createdAt: at(0) }, { role: 'agent', createdAt: at(3) }])).toEqual(['first', 'last']);
  });
  it('isBreak keeps special cards out of a group', () => {
    expect(groupPositions([agent(0), agent(1), agent(2)], { isBreak: (i) => i === 1 })).toEqual(['single', 'single', 'single']);
  });
});
