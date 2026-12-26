import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_TAB_KEY, chatTabForKey, splitPinned } from './phone-chat-tabs';

describe('chatTabForKey', () => {
  it('moves with the arrows and wraps around', () => {
    expect(chatTabForKey('agents', 'ArrowRight')).toBe('groups');
    expect(chatTabForKey('people', 'ArrowRight')).toBe('agents');
    expect(chatTabForKey('agents', 'ArrowLeft')).toBe('people');
    expect(chatTabForKey('groups', 'Home')).toBe('agents');
    expect(chatTabForKey('groups', 'End')).toBe('people');
    expect(chatTabForKey('groups', 'Enter')).toBeNull();
  });
});

describe('splitPinned', () => {
  it('puts the last pinned on top and keeps the order of the rest', () => {
    const { pinned, rest } = splitPinned([1, 2, 3, 4], (n) => `conv:${n}`, ['conv:2', 'conv:4', 'agent:1']);
    expect(pinned).toEqual([4, 2]);
    expect(rest).toEqual([1, 3]);
  });
});

describe('remembered tab', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());
  const load = () => import('./phone-chat-tabs');

  it('defaults to agents, also with an unknown saved value', async () => {
    vi.stubGlobal('window', { localStorage: { getItem: () => 'other', setItem: () => undefined } });
    expect((await load()).readChatTab()).toBe('agents');
  });

  it('reads back what it saved', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) } });
    const tabs = await load();
    tabs.saveChatTab('people');
    expect(store.get(CHAT_TAB_KEY)).toBe('people');
    expect(tabs.readChatTab()).toBe('people');
  });

  it('keeps the tab in memory when the storage is blocked', async () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('window', { localStorage: { getItem: blocked, setItem: blocked } });
    const tabs = await load();
    expect(tabs.readChatTab()).toBe('agents');
    tabs.saveChatTab('groups');
    expect(tabs.readChatTab()).toBe('groups');
  });
});
