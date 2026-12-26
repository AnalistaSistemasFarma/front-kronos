import { describe, expect, it } from 'vitest';
import { pickPersonalAgent } from './personal-agent';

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
