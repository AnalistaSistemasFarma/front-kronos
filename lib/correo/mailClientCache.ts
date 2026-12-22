import type { Carpeta } from './types';
import type { EstadoCorreo, HiloVista, MensajeLista } from '../../components/correo/correoClient';

/**
 * Browser cache of the mail module (stale-while-revalidate). It only decides what is painted FIRST:
 * every reader asks the server again right away and replaces the cached copy.
 *
 * - One owner: every call carries the email of the session. A different email empties the cache first,
 *   so one user never sees the mail of another one, not even in the same tab.
 * - Lists, folders and module status: memory plus sessionStorage (this tab only), WITHOUT the text
 *   preview of each message. Threads (message bodies): memory only, never in browser storage.
 * - Emptied on logout (closeMailCache), on user change and when the server answers 401/403.
 */

const STORAGE_KEY = 'synerlink:mail-cache:v1';
/** Older copies are not painted. */
export const LIST_MAX_AGE_MS = 4 * 60 * 60_000;
export const THREAD_MAX_AGE_MS = 15 * 60_000;
export const MAX_LISTS = 6;
/** Only the first page of a folder is kept. */
export const MAX_LIST_ROWS = 25;
export const MAX_THREADS = 20;
/** Size limits in characters of message HTML (inline images are data: URIs and can be large). */
export const MAX_THREAD_CHARS = 3_000_000;
export const MAX_TOTAL_THREAD_CHARS = 20_000_000;

export interface CachedList {
  rows: MensajeLista[];
  next: string | null;
}
interface Timed<T> {
  at: number;
  value: T;
}
interface Snapshot {
  owner: string;
  status: Timed<EstadoCorreo> | null;
  folders: Timed<Carpeta[]> | null;
  /** Folder id ('' = inbox) and its first page, most recently used last. */
  lists: Array<[string, Timed<CachedList>]>;
}

let snapshot: Snapshot | null = null;
const threads = new Map<string, Timed<HiloVista> & { chars: number }>();
/** After logout nothing is stored again until the page reloads (a late response could still arrive). */
let closed = false;

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

const normalize = (email: string | null | undefined) => String(email ?? '').trim().toLowerCase();

function parse(raw: string | null): Snapshot | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<Snapshot>;
    if (typeof s.owner !== 'string' || !s.owner || !Array.isArray(s.lists)) return null;
    return { owner: s.owner, status: s.status ?? null, folders: s.folders ?? null, lists: s.lists };
  } catch {
    return null;
  }
}

function persist(): void {
  if (!snapshot) return;
  try {
    const lists = snapshot.lists.map(([k, l]) => [k, { at: l.at, value: { ...l.value, rows: l.value.rows.map((r) => ({ ...r, extracto: '' })) } }]);
    storage()?.setItem(STORAGE_KEY, JSON.stringify({ ...snapshot, lists }));
  } catch {
    /* storage blocked or full: the memory copy still works */
  }
}

/** Empties everything: memory and this tab's storage. */
export function clearMailCache(): void {
  snapshot = null;
  threads.clear();
  try {
    storage()?.removeItem(STORAGE_KEY);
  } catch {
    /* nothing stored */
  }
}

/** Logout: empties the cache and refuses new writes until the page reloads. */
export function closeMailCache(): void {
  closed = true;
  clearMailCache();
}

/** Tests only: simulates a page load (memory is lost, sessionStorage stays). */
export function simulatePageLoad(): void {
  snapshot = null;
  threads.clear();
  closed = false;
}

/** Cache of this user, or null (no session, logged out). A different owner empties the cache. */
function open(email: string | null | undefined): Snapshot | null {
  const owner = normalize(email);
  if (!owner || closed) return null;
  if (!snapshot) {
    let raw: string | null = null;
    try {
      raw = storage()?.getItem(STORAGE_KEY) ?? null;
    } catch {
      /* storage blocked */
    }
    snapshot = parse(raw);
  }
  if (snapshot && snapshot.owner !== owner) clearMailCache();
  snapshot ??= { owner, status: null, folders: null, lists: [] };
  return snapshot;
}

/** Drops the cache if it belongs to someone else (called when the session email changes). */
export function keepMailCacheOnlyFor(email: string): void {
  open(email);
}

function fresh<T>(entry: Timed<T> | null | undefined, maxAge: number, now: number): T | null {
  return entry && now - entry.at < maxAge && now >= entry.at ? entry.value : null;
}

export function readStatus(email: string | null | undefined, now = Date.now()): EstadoCorreo | null {
  const value = fresh(open(email)?.status, LIST_MAX_AGE_MS, now);
  // The status names its own user: it must be the one of the session.
  return value && normalize(value.usuario?.email) === normalize(email) ? value : null;
}

export function writeStatus(email: string | null | undefined, value: EstadoCorreo, now = Date.now()): void {
  const s = open(email);
  if (!s || normalize(value.usuario?.email) !== s.owner) return;
  s.status = { at: now, value };
  persist();
}

export function readFolders(email: string | null | undefined, now = Date.now()): Carpeta[] | null {
  return fresh(open(email)?.folders, LIST_MAX_AGE_MS, now);
}

export function writeFolders(email: string | null | undefined, value: Carpeta[], now = Date.now()): void {
  const s = open(email);
  if (!s) return;
  s.folders = { at: now, value };
  persist();
}

export function readList(email: string | null | undefined, folder: string, now = Date.now()): CachedList | null {
  return fresh(open(email)?.lists.find(([k]) => k === folder)?.[1], LIST_MAX_AGE_MS, now);
}

/** `at`: when the server answered (a local change does not make the list newer). */
export function writeList(email: string | null | undefined, folder: string, value: CachedList, at = Date.now()): void {
  const s = open(email);
  if (!s) return;
  const complete = value.rows.length <= MAX_LIST_ROWS;
  const entry: CachedList = { rows: value.rows.slice(0, MAX_LIST_ROWS), next: complete ? value.next : null };
  s.lists = [...s.lists.filter(([k]) => k !== folder), [folder, { at, value: entry }] as [string, Timed<CachedList>]].slice(-MAX_LISTS);
  persist();
}

export function readThread(email: string | null | undefined, conversationId: string, now = Date.now()): HiloVista | null {
  if (!open(email)) return null;
  const entry = threads.get(conversationId);
  const value = fresh(entry, THREAD_MAX_AGE_MS, now);
  if (!value) {
    threads.delete(conversationId);
    return null;
  }
  // Most recently used last.
  threads.delete(conversationId);
  threads.set(conversationId, entry!);
  return value;
}

export function writeThread(email: string | null | undefined, value: HiloVista, now = Date.now()): void {
  if (!open(email)) return;
  threads.delete(value.conversationId);
  const chars = value.mensajes.reduce((sum, m) => sum + m.html.length, 0);
  if (chars > MAX_THREAD_CHARS) return;
  threads.set(value.conversationId, { at: now, value, chars });
  let total = [...threads.values()].reduce((sum, t) => sum + t.chars, 0);
  for (const [id, t] of threads) {
    if (threads.size <= MAX_THREADS && total <= MAX_TOTAL_THREAD_CHARS) break;
    threads.delete(id);
    total -= t.chars;
  }
}

export function dropThreads(conversationIds: string[]): void {
  for (const id of conversationIds) threads.delete(id);
}

/** A change made here (read flag, delete) that a list requested earlier may not include yet. */
export interface LocalChange {
  read?: boolean;
  removed?: boolean;
  /** When the server confirmed it; null while the request is in flight. */
  settledAt: number | null;
}

/** Applies to a server list the local changes that were not confirmed before that list was requested. */
export function applyLocalChanges(rows: MensajeLista[], changes: ReadonlyMap<string, LocalChange>, requestedAt: number): MensajeLista[] {
  const pending = (id: string) => {
    const c = changes.get(id);
    return c && (c.settledAt === null || c.settledAt >= requestedAt) ? c : null;
  };
  return rows
    .filter((r) => !pending(r.id)?.removed)
    .map((r) => {
      const read = pending(r.id)?.read;
      return read === undefined || read === r.leido ? r : { ...r, leido: read };
    });
}
