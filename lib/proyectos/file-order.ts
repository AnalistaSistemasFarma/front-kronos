/**
 * MANUAL ORDER of the project files (2026-12-17). Pure rules shared by the API, the page and the MCP.
 *
 *   - An owner or an editor drags the files (or uses move up / move down) and the order is saved for
 *     every member in chat_project_file.sort_order.
 *   - Files with an order come first (ascending). Files without one (NULL: the project was never
 *     ordered, or the file predates the order) come after them, newest first: the previous behaviour.
 *   - Once a project has an order, a new upload takes max + 1, so it lands at the end.
 */
import { MAX_PROJECT_FILES } from '../chat/projects-rules';

export interface OrderableFile {
  id: number;
  sortOrder: number | null;
  createdAt: Date | string;
}

function time(value: Date | string): number {
  const t = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isNaN(t) ? 0 : t;
}

/** Comparator: ordered files first (ascending, then by id); the rest newest first (then by id, descending). */
export function compareProjectFiles(a: OrderableFile, b: OrderableFile): number {
  const aOrdered = a.sortOrder !== null;
  const bOrdered = b.sortOrder !== null;
  if (aOrdered && bOrdered) return (a.sortOrder as number) - (b.sortOrder as number) || a.id - b.id;
  if (aOrdered !== bOrdered) return aOrdered ? -1 : 1;
  return time(b.createdAt) - time(a.createdAt) || b.id - a.id;
}

/** Returns a sorted copy; `pick` maps each item to its order fields. */
export function sortProjectFiles<T>(files: readonly T[], pick: (file: T) => OrderableFile): T[] {
  return [...files].sort((a, b) => compareProjectFiles(pick(a), pick(b)));
}

/**
 * Validates the body of PUT /api/proyectos/[id]/archivos/order: `fileIds` must be a list of distinct
 * positive integers with at most MAX_PROJECT_FILES items. Returns null when it is not.
 */
export function parseFileOrder(raw: unknown): number[] | null {
  const ids = (raw as { fileIds?: unknown } | null)?.fileIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_PROJECT_FILES) return null;
  if (!ids.every((id) => typeof id === 'number' && Number.isInteger(id) && id > 0 && id <= 2_147_483_647)) return null;
  return new Set(ids).size === ids.length ? (ids as number[]) : null;
}

/** True when `requested` holds exactly the files of the project (same ids, no more, no less). */
export function sameFileSet(requested: readonly number[], existing: readonly number[]): boolean {
  if (requested.length !== existing.length) return false;
  const set = new Set(existing);
  return requested.every((id) => set.has(id));
}

/** Moves one item of a list to another position (returns a copy; out-of-range indexes change nothing). */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const copy = [...list];
  if (from === to || from < 0 || to < 0 || from >= copy.length || to >= copy.length) return copy;
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item);
  return copy;
}

/**
 * The page reorders the files of ONE folder; the API saves the order of the whole project. Puts the
 * new order of that folder back in the slots its files had in the full list, leaving the other
 * folders where they were.
 */
export function mergeFolderOrder(allIds: readonly number[], folderOrder: readonly number[]): number[] {
  const inFolder = new Set(folderOrder);
  let next = 0;
  return allIds.map((id) => (inFolder.has(id) ? folderOrder[next++] : id));
}

/** Order values for `count` new files: max + 1, max + 2… when the project has an order; NULL otherwise. */
export function nextSortOrders(maxSortOrder: number | null | undefined, count: number): (number | null)[] {
  if (maxSortOrder === null || maxSortOrder === undefined) return Array.from({ length: count }, () => null);
  return Array.from({ length: count }, (_, i) => maxSortOrder + i + 1);
}
