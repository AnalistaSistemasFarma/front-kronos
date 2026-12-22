/**
 * Browser side of the progressive loading (pure): reads the event lines and keeps what the page
 * shows. A block keeps its previous content until the new one arrives.
 */
import type { BlockOutline, DashboardEvent, LayoutNode, ResolvedBlock, Slicer } from './interactive';
import type { SourceStatus } from './loading/page-facts';

export const STREAM_CONTENT_TYPE = 'application/x-ndjson';

export type StreamMessage = DashboardEvent | { type: 'ping' } | { type: 'error'; message: string };

export interface DashboardView {
  layout: LayoutNode;
  outlines: BlockOutline[];
  blocks: Map<number, ResolvedBlock>;
  /** Blocks that still show the answer to the previous filters. */
  outdated: ReadonlySet<number>;
  slicers: Slicer[];
  sources: SourceStatus[];
}

export function applyEvent(view: DashboardView | null, event: StreamMessage): DashboardView | null {
  if (event.type === 'layout') {
    // Keep only the content of blocks whose definition did not change.
    const keep = new Map<number, ResolvedBlock>();
    for (const o of event.blocks) {
      const old = view?.blocks.get(o.id);
      if (old && old.specKey === o.specKey) keep.set(o.id, old);
    }
    const slicers = event.slicers.map((s) => {
      const old = s.pending ? view?.slicers.find((x) => x.kind === s.kind && x.dimension === s.dimension) : undefined;
      return old ? { ...s, values: old.values } : s;
    });
    return { layout: event.layout, outlines: event.blocks, blocks: keep, outdated: new Set(keep.keys()), slicers, sources: [] };
  }
  if (!view) return view;
  if (event.type === 'block') {
    const outdated = new Set(view.outdated);
    outdated.delete(event.block.id);
    return { ...view, blocks: new Map(view.blocks).set(event.block.id, event.block), outdated };
  }
  if (event.type === 'slicers') {
    const slicers = event.slicers.map((s) => (s.pending ? { ...s, values: view.slicers.find((x) => x.dimension === s.dimension)?.values ?? [] } : s));
    return { ...view, slicers };
  }
  if (event.type === 'sources') return { ...view, sources: event.sources };
  return view;
}

/** Splits a chunk of text into whole lines; `rest` is the unfinished one. */
export function splitLines(buffer: string, chunk: string): { messages: StreamMessage[]; rest: string } {
  const lines = (buffer + chunk).split('\n');
  const rest = lines.pop() ?? '';
  return { messages: lines.filter((l) => l.trim()).map((l) => JSON.parse(l) as StreamMessage), rest };
}

// ---------------------------------------------------------------------------
// Texts
// ---------------------------------------------------------------------------

const ZONE = 'America/Bogota';

/** "de las 8:05 a. m.", "de la 1:20 p. m.", "del 21 dic, 5:40 p. m." (Colombia). */
export function dataTime(iso: string, now: number): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: ZONE }).replace(/[  ]/g, ' ');
  const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: ZONE });
  if (day(at) === day(new Date(now))) return `${/^1:/.test(time) ? 'de la' : 'de las'} ${time}`;
  const date = at.toLocaleDateString('es-CO', { day: 'numeric', month: 'short', timeZone: ZONE }).replace(' de ', ' ').replace('.', '');
  return `del ${date}, ${time}`;
}

export function nameList(names: readonly string[], max = 4): string {
  const shown = names.slice(0, max);
  const more = names.length - shown.length;
  if (more > 0) return `${shown.join(', ')} y ${more} más`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} y ${shown[shown.length - 1]}` : shown[0] ?? '';
}

export interface BlockNote {
  tone: 'loading' | 'warning';
  text: string;
}

const statusesOf = (block: number, sources: readonly SourceStatus[]) => sources.filter((s) => s.blocks.includes(block)).flatMap((s) => s.companies);

/** What the person must know about the data of one block: who is missing, who failed, what is old. */
export function blockNotes(block: number, sources: readonly SourceStatus[], hasContent: boolean, now: number): BlockNote[] {
  const companies = statusesOf(block, sources);
  const out: BlockNote[] = [];
  const names = (list: typeof companies) => nameList([...new Set(list.map((c) => c.name).filter(Boolean))]);
  const loading = companies.filter((c) => c.state === 'loading');
  if (loading.length > 0 && names(loading)) {
    out.push({ tone: 'loading', text: hasContent ? `Resultado parcial: falta cargar ${names(loading)}.` : `Cargando ${names(loading)}…` });
  }
  const failed = companies.filter((c) => c.state === 'failed' && c.name);
  const byMessage = new Map<string, typeof failed>();
  for (const c of failed) {
    const key = `${c.loadedAt ? 'old' : 'none'}|${c.message ?? ''}`;
    byMessage.set(key, [...(byMessage.get(key) ?? []), c]);
  }
  for (const list of byMessage.values()) {
    const oldest = list.map((c) => c.loadedAt).filter((x): x is string => Boolean(x)).sort()[0];
    out.push({
      tone: 'warning',
      text: oldest
        ? `No se actualizó ${names(list)}: ${list[0].message}. Se muestran sus datos ${dataTime(oldest, now)}`
        : `Sin datos de ${names(list)}: ${list[0].message}.`,
    });
  }
  return out;
}

export interface LoadSummary {
  /** Oldest data on the page. */
  asOf: string | null;
  done: number;
  total: number;
  failed: number;
}

/** Totals for the top bar. */
export function loadSummary(sources: readonly SourceStatus[]): LoadSummary {
  const all = sources.flatMap((s) => s.companies);
  const times = all.map((c) => c.loadedAt).filter((x): x is string => Boolean(x)).sort();
  return {
    asOf: times[0] ?? null,
    done: all.filter((c) => c.state === 'ready' || c.state === 'failed').length,
    total: all.length,
    failed: all.filter((c) => c.state === 'failed').length,
  };
}
