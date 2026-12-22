/**
 * Slices: the unit of loading of "Mis tableros" (pure).
 *
 * A slice is what ONE source answers for ONE company, ONE window and ONE set of fields. A slice
 * never depends on who asks, so its stored result can be reused by anyone who may see it. WHO may
 * see it is never stored: it is decided again on every request (company_user, access rules and
 * sensitive grants are read from the database) and only the slices of that scope are looked up.
 *
 * The key carries everything that changes the content:
 *   - the catalog stamp (any change in "Catálogo de datos" starts from zero);
 *   - the company and its backend (SAP company database);
 *   - the exact set of readable fields: a person with a sensitive grant and one without it never
 *     share a slice.
 */
import { createHash } from 'node:crypto';
import type { FactRow } from '../model';
import type { FactSet } from '../sources/registry';

/** Bump when the meaning of the stored facts changes in code: old rows are never read again. */
export const SLICE_FORMAT = 1;

export interface SliceCompany {
  id: number;
  name: string;
  /** Reads of the same lane run one after another, in every process. */
  lane: string;
  /** Identity of the backend that answers (e.g. SAP host + company database). */
  backend?: string;
}

export interface SliceRequest {
  window: { from: string; to: string };
  lines: boolean;
  role?: 'any' | 'requester' | 'responsible';
}

export interface SliceRef {
  /** SHA-256 of the scope (hex). */
  key: string;
  sourceKey: string;
  company: SliceCompany;
  /** Months of the window (load cost history). */
  months: number;
}

export interface StoredSlice {
  set: FactSet;
  loadedAt: number;
}

/** Whole months a window touches. */
export function windowMonths(window: { from: string; to: string }): number {
  const [y1, m1] = window.from.split('-').map(Number);
  const [y2, m2] = window.to.split('-').map(Number);
  return Math.max(1, (y2 - y1) * 12 + (m2 - m1) + 1);
}

export function sliceRef(
  input: { sourceKey: string; stamp: string; company: SliceCompany; request: SliceRequest; columns: readonly string[] },
  today: string
): SliceRef {
  const { sourceKey, stamp, company, request, columns } = input;
  // A window that ends today keeps its key tomorrow: the page opens with yesterday's result at once.
  const to = request.window.to === today ? 'today' : request.window.to;
  const scope = [
    SLICE_FORMAT,
    sourceKey,
    stamp,
    company.id,
    company.backend ?? '',
    request.window.from,
    to,
    request.lines ? 'L' : 'H',
    request.role ?? 'any',
    [...new Set(columns.map((c) => c.toLowerCase()))].sort(),
  ];
  return {
    key: createHash('sha256').update(JSON.stringify(scope)).digest('hex'),
    sourceKey,
    company,
    months: windowMonths(request.window),
  };
}

// ---------------------------------------------------------------------------
// Stored format: by column, texts as an index into a dictionary (small on disk and in memory).
// ---------------------------------------------------------------------------

interface PackedColumn {
  key: string;
  /** Distinct texts; then `values` are indexes (null = empty). */
  texts?: string[];
  values: Array<number | string | null>;
}

interface PackedFacts {
  rows: number;
  truncated: boolean;
  companyId: number | null;
  columns: PackedColumn[];
}

export function packFacts(set: FactSet): string {
  const keys = new Set<string>();
  for (const f of set.facts) for (const k in f) keys.add(k);
  const columns = [...keys].map((key): PackedColumn => {
    const raw = set.facts.map((f) => f[key] ?? null);
    if (raw.some((v) => typeof v === 'number')) return { key, values: raw };
    const index = new Map<string, number>();
    const values = raw.map((v) => {
      if (v === null) return null;
      const text = String(v);
      let i = index.get(text);
      if (i === undefined) index.set(text, (i = index.size));
      return i;
    });
    return { key, texts: [...index.keys()], values };
  });
  return JSON.stringify({ rows: set.facts.length, truncated: set.truncated, companyId: set.companyId, columns } satisfies PackedFacts);
}

export function unpackFacts(json: string): FactSet {
  const packed = JSON.parse(json) as PackedFacts;
  const facts: FactRow[] = Array.from({ length: packed.rows }, () => ({}));
  for (const c of packed.columns) {
    for (let i = 0; i < packed.rows; i++) {
      const v = c.values[i] ?? null;
      facts[i][c.key] = v !== null && c.texts ? c.texts[v as number] : v;
    }
  }
  return { facts, truncated: packed.truncated, companyId: packed.companyId };
}
