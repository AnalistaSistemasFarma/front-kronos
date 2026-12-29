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

/** Pinned chats kept on top of each tab; the other pinned ones go in the list by last message. */
export const MAX_PINNED_ON_TOP = 3;

function messageTime(iso: string | null | undefined): number {
  const time = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

/**
 * Standard messenger order: newest message first, chats without messages last. At most
 * `MAX_PINNED_ON_TOP` pinned chats go on top, the ones with the newest message. Ties use the name
 * when it is given and keep the received order otherwise.
 */
export function orderChats<T>(
  items: readonly T[],
  {
    keyOf,
    lastMessageAt,
    nameOf,
    pins,
  }: {
    keyOf: (item: T) => string;
    lastMessageAt: (item: T) => string | null | undefined;
    nameOf?: (item: T) => string;
    pins: readonly string[];
  }
): { pinned: T[]; rest: T[] } {
  const pinnedKeys = new Set(pins);
  const sorted = [...items].sort((a, b) => {
    const timeA = messageTime(lastMessageAt(a));
    const timeB = messageTime(lastMessageAt(b));
    if (timeA !== timeB) return timeB > timeA ? 1 : -1;
    return nameOf ? nameOf(a).localeCompare(nameOf(b), 'es') : 0;
  });
  const pinned = sorted.filter((item) => pinnedKeys.has(keyOf(item))).slice(0, MAX_PINNED_ON_TOP);
  const onTop = new Set(pinned);
  return { pinned, rest: sorted.filter((item) => !onTop.has(item)) };
}
