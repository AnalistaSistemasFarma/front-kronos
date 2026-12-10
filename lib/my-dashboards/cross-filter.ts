/**
 * Cross-filter state of an interactive page (pure, shared by the server and the browser).
 */
import type { DimensionFilter } from './model';

export interface CrossFilter {
  dimension: string;
  value: string;
  /** Block that produced the click: the filter applies to every OTHER block. */
  origin: number;
}

/** Click on a value of a block: toggles the cross-filter (click again clears it). One cross-filter per block. */
export function toggleCrossFilter(current: readonly CrossFilter[], click: CrossFilter): CrossFilter[] {
  const same = current.find((c) => c.origin === click.origin && c.dimension === click.dimension && c.value === click.value);
  const others = current.filter((c) => c.origin !== click.origin);
  return same ? others : [...others, click];
}

/** Filters that apply to one block: slicers + cross-filters from OTHER blocks, merged per dimension (intersection). */
export function filtersForBlock(state: { filters: readonly DimensionFilter[]; crossFilters: readonly CrossFilter[] }, blockId: number): DimensionFilter[] {
  const out = new Map<string, Set<string>>();
  const add = (dimension: string, values: readonly string[]) => {
    const prev = out.get(dimension);
    if (!prev) out.set(dimension, new Set(values));
    else out.set(dimension, new Set(values.filter((v) => prev.has(v))));
  };
  for (const f of state.filters) add(f.dimension, f.values);
  for (const c of state.crossFilters) if (c.origin !== blockId) add(c.dimension, [c.value]);
  return [...out.entries()].map(([dimension, values]) => ({ dimension, values: [...values] }));
}

