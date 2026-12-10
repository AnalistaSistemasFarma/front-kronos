/**
 * Size rules of the chat docked next to a dashboard ("Editar con IA", 2026-12-10).
 * Desktop: a right panel 320–640 px wide (and never leaving less than 360 px to the dashboard).
 * Phone (< 768 px): a bottom sheet between 30 % and 90 % of the visible height (half by default).
 */
export const DOCK_MIN_WIDTH = 320;
export const DOCK_MAX_WIDTH = 640;
export const DOCK_DEFAULT_WIDTH = 400;
export const DOCK_COLLAPSED_WIDTH = 44;
export const DOCK_MIN_DASHBOARD_WIDTH = 360;
export const DOCK_PHONE_QUERY = '(max-width: 767px)';
export const DOCK_SHEET_MIN = 0.3;
export const DOCK_SHEET_MAX = 0.9;
export const DOCK_SHEET_DEFAULT = 0.5;
export const DOCK_WIDTH_STORAGE_KEY = 'synerlink.myDashboards.aiDock.width';
export const DOCK_AGENT_STORAGE_KEY = 'synerlink.myDashboards.aiDock.agent';
/** Default assistant of the pilot (Orus). */
export const DOCK_DEFAULT_AGENT_CODE = 'horus';

/** Width within 320–640 px that still leaves room for the dashboard on narrow screens. */
export function clampDockWidth(width: number, viewportWidth: number): number {
  const w = Number.isFinite(width) ? width : DOCK_DEFAULT_WIDTH;
  const roomy = Math.max(DOCK_MIN_WIDTH, viewportWidth - DOCK_MIN_DASHBOARD_WIDTH);
  return Math.round(Math.min(DOCK_MAX_WIDTH, roomy, Math.max(DOCK_MIN_WIDTH, w)));
}

export function clampSheetFraction(fraction: number): number {
  const f = Number.isFinite(fraction) ? fraction : DOCK_SHEET_DEFAULT;
  return Math.min(DOCK_SHEET_MAX, Math.max(DOCK_SHEET_MIN, f));
}

/** Stored width, or the default. Storage can be missing or throw (private mode): never fails. */
export function readStoredDockWidth(storage: Pick<Storage, 'getItem'> | null | undefined): number {
  try {
    const raw = storage?.getItem(DOCK_WIDTH_STORAGE_KEY);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) ? n : DOCK_DEFAULT_WIDTH;
  } catch {
    return DOCK_DEFAULT_WIDTH;
  }
}

export function storeDockValue(storage: Pick<Storage, 'setItem'> | null | undefined, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // Blocked storage: the panel simply forgets the value.
  }
}

export function readDockValue(storage: Pick<Storage, 'getItem'> | null | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** Assistant to show: the remembered one, else Orus (horus), else the first one the person can use. */
export function pickDockAgent<T extends { code: string }>(agents: readonly T[], remembered: string | null): T | null {
  return agents.find((a) => a.code === remembered) ?? agents.find((a) => a.code === DOCK_DEFAULT_AGENT_CODE) ?? agents[0] ?? null;
}
