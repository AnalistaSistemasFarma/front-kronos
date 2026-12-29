/**
 * Pending counts of the home page, kept ~2 minutes per person in the memory of the server (2026-12-28).
 * Everybody opens that page every morning: without this, each visit would ask the database again.
 * It hangs from globalThis because every route is its own bundle and all of them must see one map.
 */
export interface PendingCounts {
  /** Authorizations waiting for the person: the «Pendientes» card of Autorizaciones. */
  authorizations: number;
  /** Other open tasks assigned to the person. */
  tasks: number;
}

export const PENDING_COUNTS_TTL_MS = 2 * 60_000;
const MAX_PEOPLE = 2_000;

type Entry = { at: number; value: Promise<PendingCounts> };
const KEY = Symbol.for('synerlink.home.pendingCounts');

function store(): Map<string, Entry> {
  const holder = globalThis as unknown as Record<symbol, Map<string, Entry> | undefined>;
  return (holder[KEY] ??= new Map());
}

/** The stored counts, or `load()`. Simultaneous visits share one query; a failure is not stored. */
export function cachedPendingCounts(userId: string, load: () => Promise<PendingCounts>, now = Date.now()): Promise<PendingCounts> {
  const map = store();
  const hit = map.get(userId);
  if (hit && now - hit.at < PENDING_COUNTS_TTL_MS) return hit.value;
  if (map.size >= MAX_PEOPLE) map.clear();
  const entry: Entry = { at: now, value: load() };
  map.set(userId, entry);
  entry.value.catch(() => {
    if (map.get(userId) === entry) map.delete(userId);
  });
  return entry.value;
}

export function forgetPendingCounts(...userIds: unknown[]): void {
  for (const id of userIds) if (id) store().delete(String(id));
}
