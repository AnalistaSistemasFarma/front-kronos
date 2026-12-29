import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_TAB_KEY, chatTabForKey, orderChats } from './phone-chat-tabs';

describe('chatTabForKey', () => {
  it('moves with the arrows and wraps around', () => {
    expect(chatTabForKey('people', 'ArrowRight')).toBe('groups');
    expect(chatTabForKey('agents', 'ArrowRight')).toBe('people');
    expect(chatTabForKey('people', 'ArrowLeft')).toBe('agents');
    expect(chatTabForKey('groups', 'Home')).toBe('people');
    expect(chatTabForKey('groups', 'End')).toBe('agents');
    expect(chatTabForKey('groups', 'Enter')).toBeNull();
  });
});

describe('orderChats', () => {
  type Chat = { id: number; at: string | null; name?: string };
  const day = (n: number) => `2026-01-${String(n).padStart(2, '0')}T10:00:00.000Z`;
  const order = (chats: Chat[], pins: string[], byName = false) => {
    const { pinned, rest } = orderChats(chats, {
      keyOf: (c) => `conv:${c.id}`,
      lastMessageAt: (c) => c.at,
      nameOf: byName ? (c) => c.name ?? '' : undefined,
      pins,
    });
    return { pinned: pinned.map((c) => c.id), rest: rest.map((c) => c.id) };
  };

  it('sorts by last message, newest first, whatever order arrives', () => {
    const chats = [{ id: 1, at: day(3) }, { id: 2, at: day(9) }, { id: 3, at: day(5) }];
    expect(order(chats, [])).toEqual({ pinned: [], rest: [2, 3, 1] });
  });

  it('sorts up to three pins by last message, not by pin order', () => {
    const chats = [{ id: 1, at: day(1) }, { id: 2, at: day(2) }, { id: 3, at: day(3) }, { id: 4, at: day(9) }];
    expect(order(chats, ['conv:1', 'conv:3', 'conv:2', 'agent:4'])).toEqual({ pinned: [3, 2, 1], rest: [4] });
  });

  it('with eight pins keeps the three newest on top and mixes the others by date', () => {
    const chats = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ id: n, at: day(n) }));
    const others = [{ id: 20, at: day(20) }, { id: 21, at: '2026-01-04T12:00:00.000Z' }];
    expect(order([...chats, ...others], chats.map((c) => `conv:${c.id}`))).toEqual({
      pinned: [8, 7, 6],
      rest: [20, 5, 21, 4, 3, 2, 1],
    });
  });

  it('puts chats without messages last, in the received order', () => {
    const chats = [{ id: 1, at: null }, { id: 2, at: 'not a date' }, { id: 3, at: day(1) }];
    expect(order(chats, [])).toEqual({ pinned: [], rest: [3, 1, 2] });
  });

  it('puts agents without a conversation last, by name', () => {
    const chats = [{ id: 1, at: null, name: 'Zeta' }, { id: 2, at: null, name: 'Ámbar' }, { id: 3, at: day(1), name: 'Zulu' }];
    expect(order(chats, [], true)).toEqual({ pinned: [], rest: [3, 2, 1] });
  });

  it('moves a chat up when it gets a message, also into the pinned ones', () => {
    const chats = [1, 2, 3, 4, 5].map((n) => ({ id: n, at: day(n) }));
    const pins = ['conv:1', 'conv:2', 'conv:3', 'conv:4'];
    expect(order(chats, pins)).toEqual({ pinned: [4, 3, 2], rest: [5, 1] });
    const updated = chats.map((c) => (c.id === 1 ? { ...c, at: day(30) } : c));
    expect(order(updated, pins)).toEqual({ pinned: [1, 4, 3], rest: [5, 2] });
  });

  it('does not change the received list', () => {
    const chats = [{ id: 1, at: day(1) }, { id: 2, at: day(2) }];
    order(chats, ['conv:2']);
    expect(chats.map((c) => c.id)).toEqual([1, 2]);
  });
});

describe('remembered tab', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());
  const load = () => import('./phone-chat-tabs');

  it('defaults to people, also with an unknown saved value', async () => {
    vi.stubGlobal('window', { localStorage: { getItem: () => 'other', setItem: () => undefined } });
    expect((await load()).readChatTab()).toBe('people');
  });

  it('reads back what it saved', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) } });
    const tabs = await load();
    tabs.saveChatTab('agents');
    expect(store.get(CHAT_TAB_KEY)).toBe('agents');
    expect(tabs.readChatTab()).toBe('agents');
  });

  it('keeps the tab in memory when the storage is blocked', async () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('window', { localStorage: { getItem: blocked, setItem: blocked } });
    const tabs = await load();
    expect(tabs.readChatTab()).toBe('people');
    tabs.saveChatTab('groups');
    expect(tabs.readChatTab()).toBe('groups');
  });
});
