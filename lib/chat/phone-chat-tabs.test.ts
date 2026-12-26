import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_TAB_KEY, chatTabForKey, splitPinned } from './phone-chat-tabs';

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
