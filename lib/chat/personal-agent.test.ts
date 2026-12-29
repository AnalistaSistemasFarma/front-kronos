import { describe, expect, it } from 'vitest';
import { barAgent, pickPersonalAgent, sortBarAgentItems } from './personal-agent';
import type { ChatRailItem } from './rail';

const agent = (idAgent: number, personal = true) => ({ idAgent, personal, sortOrder: idAgent });
const never = () => null;

describe('pickPersonalAgent', () => {
  it('is none without a personal assistant, also when others are available', () => {
    expect(pickPersonalAgent([agent(1, false), { idAgent: 2, sortOrder: 2 }], ['agent:1'], () => '2026-12-01')).toBeNull();
  });

  it('prefers the last pinned over the most recent conversation', () => {
    const recent = (id: number) => (id === 3 ? '2026-12-20T10:00:00Z' : '2026-12-01T10:00:00Z');
    expect(pickPersonalAgent([agent(1), agent(2), agent(3)], ['agent:2', 'conv:9', 'agent:1'], recent)?.idAgent).toBe(1);
    expect(pickPersonalAgent([agent(1), agent(2), agent(3)], [], recent)?.idAgent).toBe(3);
  });

  it('falls back to the order of the catalog', () => {
    expect(pickPersonalAgent([agent(5), agent(4)], [], never)?.idAgent).toBe(4);
  });
});

describe('barAgent', () => {
  it('the choice wins, also for a shared assistant', () => {
    expect(barAgent([agent(1), agent(2, false)], 2, agent(1))?.idAgent).toBe(2);
    expect(barAgent([agent(2, false), agent(3, false)], 3, null)?.idAgent).toBe(3);
  });

  it('is automatic without a choice, or when the chosen one is no longer available', () => {
    expect(barAgent([agent(1)], 0, agent(1))?.idAgent).toBe(1);
    expect(barAgent([agent(1)], 9, agent(1))?.idAgent).toBe(1);
    expect(barAgent([agent(1, false)], 9, null)).toBeNull();
  });
});

describe('sortBarAgentItems', () => {
  it('own ones first, then by activity, and only assistants', () => {
    const item = (idAgent: number, lastMessageAt: string | null, kind = 'agent') =>
      ({ key: kind === 'agent' ? `agent:${idAgent}` : `conv:${idAgent}`, kind, name: `n${idAgent}`, idAgent, lastMessageAt, sortOrder: idAgent }) as ChatRailItem;
    const items = [item(1, '2026-12-20T00:00:00Z'), item(8, null, 'people'), item(2, null), item(3, '2026-12-22T00:00:00Z')];
    expect(sortBarAgentItems(items, [agent(1, false), agent(2), agent(3, false)]).map((i) => i.idAgent)).toEqual([2, 3, 1]);
  });
});
