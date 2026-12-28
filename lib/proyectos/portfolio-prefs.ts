/**
 * Projects portfolio preferences kept in the browser (2026-12-11). Storage can be missing or throw
 * (private window, blocked site data, previews): every read and write is wrapped and the screen works
 * without it.
 *
 * KPI cards: shown or collapsed. Without a stored choice the cards show on a desktop and start
 * collapsed on a phone (Nicolás: "ya se ve muy cargado").
 */
export const KPIS_KEY = 'projects.portfolio.kpis';
export type KpisPref = 'shown' | 'collapsed';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function browserStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Stored choice, or null when there is none (or storage is unavailable). */
export function readKpisPref(storage: StorageLike | null = browserStorage()): KpisPref | null {
  try {
    const v = storage?.getItem(KPIS_KEY);
    return v === 'shown' || v === 'collapsed' ? v : null;
  } catch {
    return null;
  }
}

/** Saves the choice; returns false when storage is unavailable (the choice then lasts this visit). */
export function writeKpisPref(pref: KpisPref, storage: StorageLike | null = browserStorage()): boolean {
  try {
    if (!storage) return false;
    storage.setItem(KPIS_KEY, pref);
    return true;
  } catch {
    return false;
  }
}

/** Whether the cards are collapsed: the stored choice wins; otherwise collapsed on a phone only. */
export function kpisCollapsed(pref: KpisPref | null, desktop: boolean): boolean {
  return pref ? pref === 'collapsed' : !desktop;
}

/** Overdue group of the phone agenda (2026-12-25): the first ones, all of them, or only its title. */
export const OVERDUE_KEY = 'projects.agenda.overdue';
export type OverduePref = 'some' | 'all' | 'collapsed';

export function readOverduePref(storage: StorageLike | null = browserStorage()): OverduePref {
  try {
    const v = storage?.getItem(OVERDUE_KEY);
    return v === 'all' || v === 'collapsed' ? v : 'some';
  } catch {
    return 'some';
  }
}

export function writeOverduePref(pref: OverduePref, storage: StorageLike | null = browserStorage()): void {
  try {
    storage?.setItem(OVERDUE_KEY, pref);
  } catch {
    /* Blocked storage: the choice only lasts this visit. */
  }
}
