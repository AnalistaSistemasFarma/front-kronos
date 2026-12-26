/** Tabs of the chat list on phones: internal one-to-one chats, groups and agents. Pure logic, no React. */
export const CHAT_TABS = [
  { id: 'people', label: 'Personas' },
  { id: 'groups', label: 'Grupos' },
  { id: 'agents', label: 'Agentes' },
] as const;

export type ChatTab = (typeof CHAT_TABS)[number]['id'];

/** «-v2»: the order changed and everyone starts once on «Personas». */
export const CHAT_TAB_KEY = 'kronos:chat-phone-tab-v2';
const DEFAULT_TAB: ChatTab = 'people';

/** Keeps the choice while the page is open when the browser blocks the storage (private mode). */
let lastTab: ChatTab | null = null;

const isChatTab = (value: unknown): value is ChatTab => CHAT_TABS.some((tab) => tab.id === value);

export function readChatTab(): ChatTab {
  try {
    const saved = window.localStorage.getItem(CHAT_TAB_KEY);
    if (isChatTab(saved)) return saved;
  } catch {
    /* private mode */
  }
  return lastTab ?? DEFAULT_TAB;
}

export function saveChatTab(tab: ChatTab): void {
  lastTab = tab;
  try {
    window.localStorage.setItem(CHAT_TAB_KEY, tab);
  } catch {
    /* private mode */
  }
}

/** The tab a key moves to (WAI-ARIA tabs pattern), or null when the key is not for the tabs. */
export function chatTabForKey(current: ChatTab, key: string): ChatTab | null {
  const at = CHAT_TABS.findIndex((tab) => tab.id === current);
  const last = CHAT_TABS.length - 1;
  if (key === 'ArrowRight') return CHAT_TABS[at === last ? 0 : at + 1].id;
  if (key === 'ArrowLeft') return CHAT_TABS[at === 0 ? last : at - 1].id;
  if (key === 'Home') return CHAT_TABS[0].id;
  if (key === 'End') return CHAT_TABS[last].id;
  return null;
}

/** Pinned items first, the last one pinned on top (same order as the rail); the rest keeps its order. */
export function splitPinned<T>(items: readonly T[], keyOf: (item: T) => string, pins: readonly string[]): { pinned: T[]; rest: T[] } {
  const order = new Map(pins.map((key, i) => [key, i]));
  const pinned = items.filter((item) => order.has(keyOf(item)));
  pinned.sort((a, b) => order.get(keyOf(b))! - order.get(keyOf(a))!);
  return { pinned, rest: items.filter((item) => !order.has(keyOf(item))) };
}
