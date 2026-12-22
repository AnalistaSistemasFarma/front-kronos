/**
 * Background refresh of the purchase cycle snapshot (pure: SAP and the database arrive as
 * dependencies). Run by the central scheduler (job_type purchase_cycle_refresh), never by a
 * web request.
 *
 *   incremental  documents created or modified since the day before the last good run, plus the
 *                payments after the last known one;
 *   full         every document of the period again: also finds deleted drafts, cancelled payments
 *                and rewritten dates. The first run of a company is always full.
 *
 * Companies run one after another and fail alone. The cursor of a company only moves after its
 * rows are stored, and every write is an upsert, so an interrupted run is simply repeated.
 * Dashboards keep reading the previous rows meanwhile.
 */
import { buildCyclePaths, chainRows, cycleLoadFrom, cyclePaths, fromMirror, MIRROR_KINDS, toMirror, unifyPeople, type ChainRow, type CycleHeader, type CycleInput, type CycleLineRow, type MirrorDoc, type MirrorKind } from './purchase-cycle';

/** Months of chains kept (the longest window a dashboard may ask for). */
export const HISTORY_MONTHS = 24;
/** Rows of one Service Layer page (lib/sap/serviceLayer.ts), to report the number of calls. */
const PAGE_SIZE = 500;
const READ_CAP = 400_000;

export type RefreshMode = 'incremental' | 'full';

export interface CycleSyncState {
  /** SAP database of the stored rows; a different one forces a clean full run. */
  sapDatabase: string | null;
  /** Local day (Colombia) of the last good run. */
  cursorDay: string | null;
  lastPayment: number;
}

export interface CycleRunStats {
  mode: RefreshMode;
  calls: number;
  changedDocuments: number;
  changedChains: number;
  chains: number;
  durationMs: number;
}

export interface CycleStore {
  /** Takes the company for this run, or null when another run holds it. */
  acquire(companyId: number, owner: string): Promise<CycleSyncState | null>;
  clear(companyId: number): Promise<void>;
  /** Inserts or updates the documents that differ. Throws when a firm document changed its number. */
  upsertDocuments(companyId: number, docs: readonly MirrorDoc[]): Promise<number>;
  /** Full run: deletes the documents of a kind that SAP no longer returns. */
  pruneDocuments(companyId: number, kind: MirrorKind, entries: readonly number[]): Promise<number>;
  readDocuments(companyId: number): Promise<Array<Pick<MirrorDoc, 'kind' | 'payload'>>>;
  /** Makes the stored chains equal to `rows`, writing only the differences. */
  replaceChains(companyId: number, rows: readonly ChainRow[]): Promise<number>;
  finish(companyId: number, owner: string, state: CycleSyncState, readAt: Date, stats: CycleRunStats): Promise<void>;
  fail(companyId: number, owner: string, error: string): Promise<void>;
}

export interface CycleJobDeps {
  store: CycleStore;
  companies(): Promise<Array<{ id: number; name: string; database: string }>>;
  getAll<T>(companyId: number, path: string, cap: number): Promise<T[]>;
  seal(text: string): string;
  owner: string;
  now?(): Date;
}

export interface CompanyResult {
  id: number;
  name: string;
  status: 'ok' | 'busy' | 'error';
  stats?: CycleRunStats;
  error?: string;
}

/** Calendar day in Colombia (UTC-5, no daylight saving). */
export function localDay(at: Date): string {
  return new Date(at.getTime() - 5 * 3_600_000).toISOString().slice(0, 10);
}

function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** First day of the oldest month kept. */
export function historyFrom(today: string): string {
  const [y, m] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - HISTORY_MONTHS, 1)).toISOString().slice(0, 10);
}

async function refreshCompany(company: { id: number; name: string; database: string }, wanted: RefreshMode, deps: CycleJobDeps): Promise<CompanyResult> {
  const { store, owner } = deps;
  const base = { id: company.id, name: company.name };
  const state = await store.acquire(company.id, owner);
  if (!state) return { ...base, status: 'busy' };
  const readAt = deps.now?.() ?? new Date();
  const today = localDay(readAt);
  try {
    if (state.sapDatabase !== null && state.sapDatabase !== company.database) {
      await store.clear(company.id);
      state.cursorDay = null;
      state.lastPayment = 0;
    }
    const mode: RefreshMode = state.cursorDay ? wanted : 'full';
    const from = historyFrom(today);
    const paths = cyclePaths(cycleLoadFrom(from), mode === 'full' ? undefined : { since: shiftDay(state.cursorDay!, -1), lastPayment: state.lastPayment });
    let calls = 0;
    const read = async (name: keyof CycleInput): Promise<unknown[]> => {
      const rows = await deps.getAll<unknown>(company.id, paths[name], READ_CAP);
      if (rows.length >= READ_CAP) throw new Error(`read cut at ${READ_CAP} rows: ${name}`);
      calls += Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
      return rows;
    };
    let changedDocuments = 0;
    let lastPayment = state.lastPayment;
    for (const { kind, lines } of MIRROR_KINDS) {
      const headers = (await read(kind)) as CycleHeader[];
      const lineRows = lines && headers.length ? ((await read(lines)) as CycleLineRow[]) : [];
      const docs = toMirror(kind, headers, lineRows, deps.seal);
      if (docs.length) changedDocuments += await store.upsertDocuments(company.id, docs);
      if (mode === 'full') changedDocuments += await store.pruneDocuments(company.id, kind, docs.map((d) => d.entry));
      if (kind === 'payments') for (const d of docs) lastPayment = Math.max(lastPayment, d.entry);
    }
    let changedChains = 0;
    let chains = 0;
    if (changedDocuments > 0 || mode === 'full') {
      const rows = chainRows(buildCyclePaths(fromMirror(await store.readDocuments(company.id)), company.id)).filter((r) => r.ChainDate >= from);
      unifyPeople(rows);
      changedChains = await store.replaceChains(company.id, rows);
      chains = rows.length;
    }
    const stats: CycleRunStats = { mode, calls, changedDocuments, changedChains, chains, durationMs: (deps.now?.() ?? new Date()).getTime() - readAt.getTime() };
    await store.finish(company.id, owner, { sapDatabase: company.database, cursorDay: today, lastPayment }, readAt, stats);
    return { ...base, status: 'ok', stats };
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 400);
    await store.fail(company.id, owner, message).catch(() => undefined);
    return { ...base, status: 'error', error: message };
  }
}

/** Refreshes every company with a Service Layer endpoint (or the given ones), one at a time. */
export async function refreshPurchaseCycle(deps: CycleJobDeps, options: { mode?: RefreshMode; companies?: readonly number[] } = {}): Promise<CompanyResult[]> {
  const out: CompanyResult[] = [];
  for (const company of await deps.companies()) {
    if (options.companies?.length && !options.companies.includes(company.id)) continue;
    out.push(await refreshCompany(company, options.mode ?? 'incremental', deps));
  }
  return out;
}

/** One line for the run log of the scheduler. */
export function describeResults(results: readonly CompanyResult[]): string {
  return results
    .map((r) => (r.stats ? `${r.name}: ${r.stats.mode}, ${r.stats.calls} calls, ${r.stats.changedDocuments} docs, ${r.stats.changedChains} chains, ${Math.round(r.stats.durationMs / 100) / 10} s` : `${r.name}: ${r.status}${r.error ? ` (${r.error.slice(0, 80)})` : ''}`))
    .join(' | ')
    .slice(0, 1000);
}
