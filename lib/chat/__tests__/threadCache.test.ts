import { describe, expect, it } from 'vitest';
import { LruThreadCache, reconcileMessages } from '../threadCache';
import type { ChatMessageDto } from '../client';

function makeMessage(overrides: Partial<ChatMessageDto> & { id: number }): ChatMessageDto {
  return {
    role: 'agent',
    body: `Message ${overrides.id}`,
    createdAt: '2026-12-03T12:00:00.000Z',
    deliveredAt: null,
    readAt: null,
    attachments: [],
    ...overrides,
  };
}

describe('reconcileMessages', () => {
  it('returns the exact same array reference when nothing changed', () => {
    const m1 = makeMessage({ id: 1, body: 'Hello' });
    const m2 = makeMessage({ id: 2, body: 'World' });
    const prev = [m1, m2];
    const incoming = [makeMessage({ id: 1, body: 'Hello' }), makeMessage({ id: 2, body: 'World' })];

    const result = reconcileMessages(prev, incoming);
    expect(result).toBe(prev);
    expect(result[0]).toBe(m1);
    expect(result[1]).toBe(m2);
  });

  it('preserves unchanged message references and updates only modified ones', () => {
    const m1 = makeMessage({ id: 1, body: 'Hello' });
    const m2 = makeMessage({ id: 2, body: 'World', reactions: [] });
    const prev = [m1, m2];
    const incoming = [
      makeMessage({ id: 1, body: 'Hello' }),
      makeMessage({
        id: 2,
        body: 'World',
        reactions: [{ emoji: '👍', count: 1, mine: true, users: [{ id: 'u1', name: 'Ana' }] }],
      }),
    ];

    const result = reconcileMessages(prev, incoming);
    expect(result).not.toBe(prev);
    expect(result[0]).toBe(m1);
    expect(result[1]).not.toBe(m2);
    expect(result[1].reactions).toHaveLength(1);
  });

  it('keeps optimistic pending messages at the end', () => {
    const m1 = makeMessage({ id: 1 });
    const pending = makeMessage({ id: -1, role: 'user', body: 'Sending…', pending: true });
    const prev = [m1, pending];
    const incoming = [makeMessage({ id: 1 })];

    const result = reconcileMessages(prev, incoming);
    expect(result).toBe(prev);
  });
});

describe('LruThreadCache', () => {
  it('evicts the least recently used entry when exceeding maxEntries', () => {
    const cache = new LruThreadCache<string>(2);
    cache.set('a', '1');
    cache.set('b', '2');
    // Touch 'a' so 'b' becomes least recently used
    expect(cache.get('a')).toBe('1');
    cache.set('c', '3');

    expect(cache.size).toBe(2);
    expect(cache.has('a')).toBe(true);
    expect(cache.has('b')).toBe(false);
    expect(cache.has('c')).toBe(true);
  });
});
