/**
 * Loads slices from their backend (pure: store, lease and clock arrive as dependencies).
 *
 *   - One load per slice: identical requests of this process share it; another process that loaded
 *     the slice while this one waited for its turn is noticed in the store.
 *   - One read at a time per lane, in EVERY process (lease in the database). Verified in PRUEBAS
 *     (2026-12-10): concurrent reads of the same SAP user on two companies of the same Service
 *     Layer sometimes answered with the other company's documents.
 *   - The next slice of the company that is already open goes first (fewer SAP logins).
 *   - A slice that takes too long is cut; a company or a server that does not answer is not asked
 *     again for a while, so it cannot hold the others.
 *   - When nobody waits for a slice any more, it leaves the queue; if it was being read, it stops
 *     at the next page.
 */
import type { FactSet } from '../sources/registry';
import type { SliceRef, StoredSlice } from './slices';

export const LOADING_LIMITS = {
  /** Stored results younger than this are shown without asking the backend again. */
  freshMs: 10 * 60_000,
  /** "Actualizar" asks again only for results older than this. */
  minRefreshMs: 60_000,
  /** Time to read one company of one source. */
  sliceTimeoutMs: 120_000,
  /** Time a source may keep a page waiting, queue included. */
  sourceTimeoutMs: 300_000,
  /** A company or server that did not answer is not asked again during this time. */
  retryAfterMs: 60_000,
  /** Time a load survives without anyone waiting (a filter change asks for it again at once). */
  abandonMs: 4_000,
  /** Consecutive slices of the same company before the oldest request goes first. */
  maxSameCompany: 12,
  leaseMs: 30_000,
  leaseRenewMs: 8_000,
  leasePollMs: 300,
} as const;

export interface SliceStore {
  /** Newest stored result per key (only the ones that exist and are within the retention). */
  read(refs: readonly SliceRef[]): Promise<Map<string, StoredSlice>>;
  write(ref: SliceRef, value: StoredSlice, loadMs: number): Promise<void>;
}

export interface LaneLease {
  /** true when this process holds the lane now. */
  acquire(lane: string, ttlMs: number): Promise<boolean>;
  /** Extends the lease. `held` false = it was lost; `wanted` = another process waits for it. */
  renew(lane: string, ttlMs: number): Promise<{ held: boolean; wanted: boolean }>;
  release(lane: string): Promise<void>;
}

/** What a running load may check (the backend client reads it through ./context.ts). */
export interface SliceContext {
  /** Hard stop: cuts the request in flight. */
  signal: AbortSignal;
  /** Throws when the load must stop before asking for another page. */
  checkpoint(): void;
}

export class SliceLoadError extends Error {
  constructor(
    message: string,
    /** 'company' / 'lane': the backend did not answer; it is not asked again for a while. */
    readonly outage: 'none' | 'company' | 'lane' = 'none'
  ) {
    super(message);
  }
}

export class SliceAbandonedError extends Error {}

export interface SliceLoaderDeps {
  store: SliceStore;
  lease: LaneLease;
  runInContext<T>(context: SliceContext, run: () => Promise<T>): Promise<T>;
  /** Converts a backend error into a message for people (Spanish) and its reach. */
  describe(error: unknown, ref: SliceRef): SliceLoadError;
  /** Called while the lane is still held, before it is given up (closes the SAP session). */
  beforeRelease(lane: string): Promise<void>;
  limits?: Partial<Record<keyof typeof LOADING_LIMITS, number>>;
  now?: () => number;
}

export interface SliceHandle {
  result: Promise<StoredSlice>;
  /** This request does not need the slice any more. */
  release(): void;
}

interface Job {
  ref: SliceRef;
  load: () => Promise<FactSet>;
  /** A stored result at least this recent, written by another process, is good enough. */
  newerThan: number;
  waiters: number;
  abandoned: boolean;
  started: boolean;
  timer?: ReturnType<typeof setTimeout>;
  resolve(value: StoredSlice): void;
  reject(error: Error): void;
  result: Promise<StoredSlice>;
}

interface Lane {
  queue: Job[];
  running: boolean;
  lastCompany: number | null;
  sameCompany: number;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface SliceLoader {
  readonly store: SliceStore;
  readonly limits: Record<keyof typeof LOADING_LIMITS, number>;
  request(ref: SliceRef, load: () => Promise<FactSet>, newerThan: number): SliceHandle;
}

export function createSliceLoader(deps: SliceLoaderDeps): SliceLoader {
  const limits = { ...LOADING_LIMITS, ...deps.limits } as Record<keyof typeof LOADING_LIMITS, number>;
  const now = deps.now ?? Date.now;
  const jobs = new Map<string, Job>();
  const lanes = new Map<string, Lane>();
  /** Lane or lane + company -> outage in effect. */
  const outages = new Map<string, { until: number; error: SliceLoadError }>();

  const companyOutageKey = (ref: SliceRef) => `${ref.company.lane}|${ref.company.id}`;

  function activeOutage(ref: SliceRef): SliceLoadError | null {
    for (const key of [ref.company.lane, companyOutageKey(ref)]) {
      const o = outages.get(key);
      if (!o) continue;
      if (o.until > now()) return o.error;
      outages.delete(key);
    }
    return null;
  }

  function settle(job: Job): void {
    clearTimeout(job.timer);
    if (jobs.get(job.ref.key) === job) jobs.delete(job.ref.key);
  }

  function takeNext(lane: Lane): Job | undefined {
    let i = lane.sameCompany < limits.maxSameCompany ? lane.queue.findIndex((j) => j.ref.company.id === lane.lastCompany) : -1;
    if (i < 0) i = 0;
    const [job] = lane.queue.splice(i, 1);
    if (!job) return undefined;
    lane.sameCompany = job.ref.company.id === lane.lastCompany ? lane.sameCompany + 1 : 1;
    lane.lastCompany = job.ref.company.id;
    return job;
  }

  /** Reads one slice while this process holds the lane. Never throws. */
  async function runJob(job: Job, leaseLost: AbortSignal): Promise<void> {
    if (job.abandoned) return;
    job.started = true;
    const controller = new AbortController();
    const cut = () => controller.abort();
    leaseLost.addEventListener('abort', cut);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const outage = activeOutage(job.ref);
      if (outage) throw outage;
      const stored = (await deps.store.read([job.ref])).get(job.ref.key);
      if (stored && stored.loadedAt >= job.newerThan) {
        job.resolve(stored);
        return;
      }
      const started = now();
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new SliceLoadError(`la consulta superó ${Math.round(limits.sliceTimeoutMs / 1000)} segundos y se detuvo`));
        }, limits.sliceTimeoutMs);
      });
      const context: SliceContext = {
        signal: controller.signal,
        checkpoint: () => {
          if (job.abandoned) throw new SliceAbandonedError('nobody waits for this slice');
          if (controller.signal.aborted) throw new SliceLoadError('la consulta se interrumpió');
        },
      };
      const reading = deps.runInContext(context, job.load);
      // The lane is given up only when the read really ended: never two reads at once.
      const set = await Promise.race([reading, timeout]).catch(async (error: unknown) => {
        await Promise.race([reading.catch(() => undefined), sleep(5_000)]);
        throw error;
      });
      const value: StoredSlice = { set, loadedAt: now() };
      await deps.store.write(job.ref, value, value.loadedAt - started).catch((error: unknown) => {
        console.warn('[my-dashboards] slice not stored:', error instanceof Error ? error.message : error);
      });
      job.resolve(value);
    } catch (error) {
      if (error instanceof SliceAbandonedError) {
        job.reject(error);
        return;
      }
      const failure = error instanceof SliceLoadError ? error : deps.describe(error, job.ref);
      if (failure.outage !== 'none' && !activeOutage(job.ref)) {
        outages.set(failure.outage === 'lane' ? job.ref.company.lane : companyOutageKey(job.ref), { until: now() + limits.retryAfterMs, error: failure });
      }
      job.reject(failure);
    } finally {
      clearTimeout(timer);
      leaseLost.removeEventListener('abort', cut);
      settle(job);
    }
  }

  async function drain(name: string, lane: Lane): Promise<void> {
    if (lane.running) return;
    lane.running = true;
    try {
      while (lane.queue.length > 0) {
        if (!(await deps.lease.acquire(name, limits.leaseMs))) {
          await sleep(limits.leasePollMs);
          continue;
        }
        const lost = new AbortController();
        let wanted = false;
        const renew = async () => {
          const r = await deps.lease.renew(name, limits.leaseMs).catch(() => ({ held: false, wanted: false }));
          wanted = r.wanted;
          if (!r.held) lost.abort();
        };
        const heartbeat = setInterval(() => void renew(), limits.leaseRenewMs);
        try {
          while (lane.queue.length > 0 && !wanted && !lost.signal.aborted) {
            const job = takeNext(lane);
            if (job) await runJob(job, lost.signal);
            if (lane.queue.length > 0) await renew();
          }
          // No session stays open without the lane.
          await deps.beforeRelease(name).catch(() => undefined);
        } finally {
          clearInterval(heartbeat);
          await deps.lease.release(name).catch(() => undefined);
        }
        // Another process waits: let it take its turn.
        if (wanted) await sleep(limits.leasePollMs * 2);
      }
    } catch (error) {
      const failure = new SliceLoadError('no se pudo organizar la consulta en este momento');
      console.error('[my-dashboards] lane', name, error instanceof Error ? error.message : error);
      for (const job of lane.queue.splice(0)) {
        settle(job);
        job.reject(failure);
      }
    } finally {
      lane.running = false;
    }
  }

  function abandonLater(job: Job): void {
    job.timer = setTimeout(() => {
      if (job.waiters > 0) return;
      job.abandoned = true;
      if (jobs.get(job.ref.key) === job) jobs.delete(job.ref.key);
      if (job.started) return; // stops at its next checkpoint
      const lane = lanes.get(job.ref.company.lane);
      const i = lane?.queue.indexOf(job) ?? -1;
      if (i >= 0) lane!.queue.splice(i, 1);
      job.reject(new SliceAbandonedError('nobody waits for this slice'));
    }, limits.abandonMs);
  }

  return {
    store: deps.store,
    limits,
    request(ref, load, newerThan) {
      let job = jobs.get(ref.key);
      if (!job) {
        let resolve!: (v: StoredSlice) => void;
        let reject!: (e: Error) => void;
        const result = new Promise<StoredSlice>((a, b) => {
          resolve = a;
          reject = b;
        });
        result.catch(() => undefined);
        job = { ref, load, newerThan, waiters: 0, abandoned: false, started: false, resolve, reject, result };
        jobs.set(ref.key, job);
        const name = ref.company.lane;
        const lane: Lane = lanes.get(name) ?? { queue: [], running: false, lastCompany: null, sameCompany: 0 };
        lanes.set(name, lane);
        lane.queue.push(job);
        void drain(name, lane);
      }
      const current = job;
      clearTimeout(current.timer);
      current.waiters += 1;
      let released = false;
      return {
        result: current.result,
        release() {
          if (released) return;
          released = true;
          current.waiters -= 1;
          if (current.waiters === 0) abandonLater(current);
        },
      };
    },
  };
}
