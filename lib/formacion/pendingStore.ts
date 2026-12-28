import { useSyncExternalStore } from 'react';

/**
 * Pending courses and videos of the person, shared by the header icon and the home page on phones
 * (2026-12-28): one request for both, and the icon steps aside while the home page shows the count.
 */
export interface PendingTraining {
  id: number;
  courseId: number;
  materialId: number | null;
  titulo: string; // english-check-ignore: field of /api/formacion/pendientes
  material: string | null;
  mensaje: string | null; // english-check-ignore: field of /api/formacion/pendientes
  divulgadoAt: string; // english-check-ignore: field of /api/formacion/pendientes
}

export interface PendingTrainingState {
  /** Null until the first answer. */
  total: number | null;
  items: PendingTraining[];
  shownInPage: boolean;
}

export const PENDING_TRAINING_TTL_MS = 3 * 60_000;
const EMPTY: PendingTrainingState = { total: null, items: [], shownInPage: false };

let state = EMPTY;
let loadedAt = 0;
let inFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function update(change: Partial<PendingTrainingState>): void {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
}

/** Asks the server unless there is a fresh answer (`force` skips that). A failure keeps the last known one. */
export function loadPendingTraining({ force = false } = {}): Promise<void> {
  if (inFlight) return inFlight;
  if (!force && Date.now() - loadedAt < PENDING_TRAINING_TTL_MS) return Promise.resolve();
  inFlight = (async () => {
    try {
      const res = await fetch('/api/formacion/pendientes', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { total?: number; items?: PendingTraining[] };
      loadedAt = Date.now();
      update({ total: Number(data.total ?? 0), items: Array.isArray(data.items) ? data.items : [] });
    } catch {
      /* Silent: the icon must not bother when the network fails. */
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

export function hasLoadedPendingTraining(): boolean {
  return loadedAt > 0;
}

/** Signed out: nothing of the previous person stays. */
export function clearPendingTraining(): void {
  loadedAt = 0;
  if (state.total !== null || state.items.length > 0) update({ total: null, items: [] });
}

export function setPendingTrainingShownInPage(shownInPage: boolean): void {
  if (state.shownInPage !== shownInPage) update({ shownInPage });
}

export function usePendingTraining(): PendingTrainingState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => EMPTY
  );
}
