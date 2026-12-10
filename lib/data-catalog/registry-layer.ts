/**
 * Catalog sources layered over the code registry of "Mis tableros" (pure state holder).
 *
 * The loader (./loader.ts) installs the built catalog sources here every time the catalog
 * changes (version stamp). Lookup rule for a key:
 *   - only a code source       -> the code source;
 *   - only a catalog source    -> the catalog source;
 *   - both                     -> the catalog source ONLY when its override_code flag is on.
 */
import type { SourceDefinition } from '../my-dashboards/sources/registry';
import type { BuiltCatalogSource } from './source-factory';

interface CatalogState {
  stamp: string | null;
  sources: ReadonlyMap<string, BuiltCatalogSource>;
}

declare global {
  var __dataCatalogState: CatalogState | undefined;
}

function state(): CatalogState {
  return (globalThis.__dataCatalogState ??= { stamp: null, sources: new Map() });
}

export function installCatalogSources(stamp: string | null, sources: ReadonlyMap<string, BuiltCatalogSource>): void {
  globalThis.__dataCatalogState = { stamp, sources };
}

export function catalogStamp(): string | null {
  return state().stamp;
}

/** Forces the next loadCatalog to rebuild (admin changes in this process). */
export function invalidateCatalogSources(): void {
  const s = state();
  globalThis.__dataCatalogState = { stamp: null, sources: s.sources };
}

export function installedCatalogSource(key: string): BuiltCatalogSource | undefined {
  return state().sources.get(key);
}

/** The catalog source that serves `key`, given whether a code source exists with that key. */
export function activeCatalogSource(key: string, hasCodeSource: boolean): BuiltCatalogSource | undefined {
  const built = state().sources.get(key);
  if (!built || !built.config.active) return undefined;
  return !hasCodeSource || built.config.overrideCode ? built : undefined;
}

/** ReadonlyMap view: code sources, with catalog sources layered on top (see rule above). */
export function layeredRegistry(code: ReadonlyMap<string, SourceDefinition>): ReadonlyMap<string, SourceDefinition> {
  const resolve = (key: string) => activeCatalogSource(key, code.has(key))?.definition ?? code.get(key);
  const snapshot = () => {
    const keys = new Set([...code.keys(), ...[...state().sources.keys()].filter((k) => activeCatalogSource(k, code.has(k)))]);
    return new Map([...keys].map((k) => [k, resolve(k)!] as const));
  };
  const map: ReadonlyMap<string, SourceDefinition> = {
    get: (key: string) => resolve(key),
    has: (key: string) => resolve(key) !== undefined,
    get size() {
      return snapshot().size;
    },
    forEach(cb: (value: SourceDefinition, key: string, m: ReadonlyMap<string, SourceDefinition>) => void) {
      snapshot().forEach((v, k) => cb(v, k, map));
    },
    entries: () => snapshot().entries(),
    keys: () => snapshot().keys(),
    values: () => snapshot().values(),
    [Symbol.iterator]: () => snapshot().entries(),
  };
  return map;
}
