import type { ChatMessageDto } from './client';

/** Maximum number of conversations kept in memory per tab (LRU). */
export const MAX_CACHED_THREADS = 24;

/**
 * If a cached thread was fetched within this window, reopening it skips the
 * full 30-message reload and lets the lightweight incremental `/poll?after=`
 * fetch only new messages/reactions.
 */
export const FRESH_THREAD_CACHE_MS = 15_000;

function sameMessageContent(a: ChatMessageDto, b: ChatMessageDto): boolean {
  if (a === b) return true;
  if (
    a.id !== b.id ||
    a.body !== b.body ||
    a.role !== b.role ||
    a.readAt !== b.readAt ||
    a.pending !== b.pending ||
    a.failed !== b.failed ||
    a.eventType !== b.eventType ||
    a.createdAt !== b.createdAt ||
    a.editedAt !== b.editedAt ||
    a.deleted !== b.deleted ||
    a.noticeFor !== b.noticeFor
  ) {
    return false;
  }
  const attA = a.attachments ?? [];
  const attB = b.attachments ?? [];
  if (attA.length !== attB.length) return false;
  for (let i = 0; i < attA.length; i++) {
    if (attA[i].id !== attB[i].id) return false;
  }
  const reactA = a.reactions ?? [];
  const reactB = b.reactions ?? [];
  if (reactA.length !== reactB.length) return false;
  for (let i = 0; i < reactA.length; i++) {
    if (
      reactA[i].emoji !== reactB[i].emoji ||
      reactA[i].count !== reactB[i].count ||
      reactA[i].mine !== reactB[i].mine
    ) {
      return false;
    }
  }
  if ((a.media?.src ?? null) !== (b.media?.src ?? null)) return false;
  return true;
}

/**
 * Reconciles an incoming chronological page of messages with the previous array,
 * preserving object references for unchanged messages so React.memo(MessageBubble)
 * and ReactMarkdown do not re-render every bubble on silent refreshes.
 */
export function reconcileMessages(
  prev: ChatMessageDto[],
  incomingOrdered: ChatMessageDto[]
): ChatMessageDto[] {
  const prevById = new Map<number, ChatMessageDto>();
  for (const m of prev) {
    if (!m.pending && !m.failed) prevById.set(m.id, m);
  }
  const pendingOrFailed = prev.filter((m) => m.pending || m.failed);
  const next: ChatMessageDto[] = [];

  for (const m of incomingOrdered) {
    const existing = prevById.get(m.id);
    next.push(existing && sameMessageContent(existing, m) ? existing : m);
  }
  for (const m of pendingOrFailed) {
    next.push(m);
  }

  if (next.length === prev.length) {
    let allSame = true;
    for (let i = 0; i < next.length; i++) {
      if (next[i] !== prev[i]) {
        allSame = false;
        break;
      }
    }
    if (allSame) return prev;
  }
  return next;
}

export class LruThreadCache<T> {
  private readonly map = new Map<string, T>();
  private readonly maxEntries: number;

  constructor(maxEntries = MAX_CACHED_THREADS) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get(key: string): T | undefined {
    const value = this.map.get(key);
    if (value === undefined) return undefined;
    // Refresh recency (LRU)
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: string, value: T): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) this.map.delete(oldestKey);
    }
    this.map.set(key, value);
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  get size(): number {
    return this.map.size;
  }
}
