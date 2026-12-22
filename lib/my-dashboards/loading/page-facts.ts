/**
 * Facts of ONE page request (pure). Groups the slices each block needs, shows what is stored at
 * once, refreshes behind and reports the state of every company.
 *
 * SECURITY: the companies and the readable fields come from the viewer of THIS request
 * (companySlices + CatalogEntry.allowedColumns, both read from the database now). A stored result
 * is reachable only through that scope, so a revoked company, source or sensitive grant stops
 * matching at once.
 */
import type { FactRow } from '../model';
import type { FactRequest, FactSet, SourceDefinition, SourceRuntime } from '../sources/registry';
import { SourceAccessError, SourceUserError, type CatalogEntry, type Viewer } from '../types';
import { SliceAbandonedError, SliceLoadError, type SliceHandle, type SliceLoader } from './slice-loader';
import { sliceRef, type SliceCompany, type SliceRef, type StoredSlice } from './slices';

export interface CompanyStatus {
  id: number | null;
  name: string;
  /** loading: nothing to show yet; refreshing: shows a stored result; failed: see `message`. */
  state: 'loading' | 'refreshing' | 'ready' | 'failed';
  /** ISO time of the data shown (absent = no data). */
  loadedAt?: string;
  message?: string;
}

export interface SourceStatus {
  /** Group id: a source with one window. */
  id: string;
  source: string;
  label: string;
  /** Blocks that use it. */
  blocks: number[];
  companies: CompanyStatus[];
}

/** The block needs facts that did not arrive yet: try again when `group` changes. */
export class PendingFactsError extends Error {
  constructor(readonly group: FactGroup) {
    super('facts not loaded yet');
  }
}

interface Part {
  company: SliceCompany | null;
  ref?: SliceRef;
  value?: StoredSlice;
  pending: boolean;
  message?: string;
  error?: unknown;
  handle?: SliceHandle;
}

export interface FactGroup {
  readonly id: string;
  readonly source: string;
  readonly label: string;
  readonly blocks: Set<number>;
  /** Changes when the data changes (not when only a status does). */
  version(): number;
  /** Every part has its final answer (data or failure). */
  settled(): boolean;
  settledAt(): number | undefined;
  /** Every part has something to show. */
  complete(): boolean;
  hasData(): boolean;
  /** Companies without data, once settled. */
  missing(): number[];
  /** Error of a group that ended without any data. */
  error(): unknown;
  facts(without?: ReadonlySet<number>): FactSet & { loadedAt: number };
  status(): SourceStatus;
  /** Resolves on the next change of data or status. */
  changed(): Promise<void>;
}

export interface PageFactsDeps {
  viewer: Viewer;
  runtime: SourceRuntime;
  /** Absent = every source is loaded whole (tests, or the loader is off). */
  slices?: SliceLoader;
  /** Catalog stamp: part of every key. */
  stamp: string;
  today: string;
  /** "Actualizar". */
  fresh: boolean;
  /** false (export): a stored result is used as it is, without refreshing it. */
  revalidate: boolean;
  /** Loads a source whole, with the short cache per person. */
  loadWhole(def: SourceDefinition, entry: CatalogEntry, req: FactRequest): Promise<StoredSlice>;
  onStatus(): void;
  now: () => number;
}

/** Time of the data: a source that reads its own stored copy says when that copy was refreshed. */
const dataTime = (v: StoredSlice): number => v.set.refreshedAt ?? v.loadedAt;

const NO_DATA: FactSet = { facts: [], truncated: false, companyId: null };

export function requestId(sourceKey: string, req: FactRequest): string {
  return `${sourceKey}|${req.window.from}|${req.window.to}|${req.lines ? 'L' : 'H'}|${req.role ?? 'any'}`;
}

export function createPageFacts(deps: PageFactsDeps) {
  const groups = new Map<string, FactGroup & { dispose(): void }>();
  let disposed = false;

  function createGroup(id: string, def: SourceDefinition, entry: CatalogEntry, req: FactRequest): FactGroup & { dispose(): void } {
    let parts: Part[] = [];
    let known = false; // the list of companies is known
    let failure: unknown;
    let version = 0;
    let merged: { version: number; without: string; value: FactSet & { loadedAt: number } } | undefined;
    let wake!: () => void;
    let next = new Promise<void>((r) => (wake = r));
    let settledAt: number | undefined;
    const notify = (data: boolean) => {
      if (data) version += 1;
      if (settled()) settledAt ??= deps.now();
      const w = wake;
      next = new Promise<void>((r) => (wake = r));
      w();
      if (!disposed) deps.onStatus();
    };

    const settled = () => failure !== undefined || (known && parts.every((p) => !p.pending));

    function fail(part: Part, message: string, error?: unknown): void {
      part.pending = false;
      part.message = message;
      part.error = error;
      part.handle?.release();
      part.handle = undefined;
      notify(false);
    }

    function ask(loader: SliceLoader, part: Part, newerThan: number): void {
      const company = part.company!;
      // The source reads with the identity of the viewer narrowed to this company.
      const scope: Viewer = { ...deps.viewer, companyIds: [company.id] };
      part.pending = true;
      const handle = loader.request(part.ref!, () => def.loadFacts!(scope, req, entry, deps.runtime), newerThan);
      part.handle = handle;
      handle.result.then(
        (value) => {
          if (!part.pending) return;
          part.value = value;
          part.pending = false;
          part.handle = undefined;
          notify(true);
        },
        (error: unknown) => {
          if (!part.pending) return;
          if (error instanceof SliceAbandonedError && !disposed) {
            ask(loader, part, newerThan); // someone else gave it up, this page did not
            return;
          }
          fail(part, error instanceof SliceLoadError ? error.message : 'no se pudo consultar en este momento', error);
        }
      );
    }

    let deadline: ReturnType<typeof setTimeout> | undefined;

    async function start(): Promise<void> {
      try {
        const loader = deps.slices;
        const companies = loader && def.companySlices ? await def.companySlices(deps.viewer, entry, deps.runtime) : null;
        if (!loader || !companies) {
          const part: Part = { company: null, pending: true };
          parts = [part];
          known = true;
          part.value = await deps.loadWhole(def, entry, req);
          part.pending = false;
          notify(true);
          return;
        }
        parts = companies.map((company) => ({
          company,
          ref: sliceRef({ sourceKey: entry.key, stamp: deps.stamp, company, request: req, columns: entry.allowedColumns }, deps.today),
          pending: true,
        }));
        const stored = await loader.store.read(parts.map((p) => p.ref!));
        if (disposed) return;
        known = true;
        const staleBefore = deps.now() - (deps.fresh ? loader.limits.minRefreshMs : loader.limits.freshMs);
        const toAsk: Part[] = [];
        for (const part of parts) {
          part.value = stored.get(part.ref!.key);
          if (!part.value || (deps.revalidate && part.value.loadedAt < staleBefore)) toAsk.push(part);
          else part.pending = false;
        }
        for (const part of toAsk) ask(loader, part, staleBefore);
        if (toAsk.length > 0) {
          deadline = setTimeout(() => {
            const minutes = Math.round(loader.limits.sourceTimeoutMs / 60_000);
            for (const part of parts) if (part.pending) fail(part, `la consulta superó ${minutes} minutos; lo que ya cargó quedó guardado, pulse Actualizar para seguir`);
          }, loader.limits.sourceTimeoutMs);
        }
        notify(true);
      } catch (error) {
        failure = error ?? new Error('unknown');
        for (const part of parts) part.pending = false;
        notify(false);
      }
    }

    const group = {
      id,
      source: entry.key,
      label: entry.label,
      blocks: new Set<number>(),
      version: () => version,
      settled,
      settledAt: () => settledAt,
      complete: () => known && failure === undefined && parts.every((p) => p.value !== undefined),
      hasData: () => failure === undefined && known && (parts.length === 0 || parts.some((p) => p.value !== undefined)),
      missing: () => parts.filter((p) => !p.value && p.company).map((p) => p.company!.id),
      error: () => {
        if (failure !== undefined) return failure;
        const denied = parts.find((p) => p.error instanceof SourceAccessError);
        if (denied) return denied.error;
        const failed = parts.filter((p) => !p.value && p.message);
        if (failed.length === 0) return undefined;
        const messages = [...new Set(failed.map((p) => p.message!))];
        const text = messages.length === 1 ? messages[0] : failed.map((p) => `${p.company?.name ?? ''}: ${p.message}`).join('; ');
        return new SourceUserError(`Ninguna empresa respondió: ${text}.`, 503);
      },
      facts(without?: ReadonlySet<number>) {
        const skip = [...(without ?? [])].sort().join(',');
        if (merged && merged.version === version && merged.without === skip) return merged.value;
        const used = parts.filter((p) => p.value && !(p.company && without?.has(p.company.id)));
        const sets = used.map((p) => p.value!.set);
        const cap = def.model?.maxFacts ?? Number.MAX_SAFE_INTEGER;
        let facts: FactRow[] = sets.length === 1 ? sets[0].facts : sets.flatMap((s) => s.facts);
        const cut = facts.length > cap;
        if (cut) facts = facts.slice(0, cap);
        const value = {
          ...(sets.length === 0 ? NO_DATA : { facts, truncated: cut || sets.some((s) => s.truncated), companyId: sets.length === 1 ? sets[0].companyId : null }),
          loadedAt: used.length ? Math.min(...used.map((p) => dataTime(p.value!))) : deps.now(),
        };
        merged = { version, without: skip, value };
        return value;
      },
      status: (): SourceStatus => ({
        id,
        source: entry.key,
        label: entry.label,
        blocks: [...group.blocks].filter((b) => b >= 0).sort((a, b) => a - b),
        companies: parts.map((p) => ({
          id: p.company?.id ?? null,
          name: p.company?.name ?? '',
          state: p.pending ? (p.value ? 'refreshing' : 'loading') : p.message ? 'failed' : 'ready',
          ...(p.value ? { loadedAt: new Date(dataTime(p.value)).toISOString() } : {}),
          ...(p.message ? { message: p.message } : {}),
        })),
      }),
      changed: () => next,
      dispose() {
        clearTimeout(deadline);
        for (const part of parts) {
          part.handle?.release();
          part.handle = undefined;
        }
      },
    };
    void start();
    return group;
  }

  return {
    group(def: SourceDefinition, entry: CatalogEntry, req: FactRequest): FactGroup {
      const id = requestId(entry.key, req);
      let g = groups.get(id);
      if (!g) groups.set(id, (g = createGroup(id, def, entry, req)));
      return g;
    },
    statuses: (): SourceStatus[] => [...groups.values()].map((g) => g.status()),
    groups: () => [...groups.values()] as FactGroup[],
    /** The person left or changed the filters: nothing of this page is needed any more. */
    dispose(): void {
      disposed = true;
      for (const g of groups.values()) g.dispose();
    },
  };
}

export type PageFacts = ReturnType<typeof createPageFacts>;
