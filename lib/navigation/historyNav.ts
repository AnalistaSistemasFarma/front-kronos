/**
 * Back / forward availability for the mobile history buttons (2026-12-13, Juan Fonseca).
 *
 * Preferred source: the Navigation API (`navigation.canGoBack` / `canGoForward`). It only lists
 * entries of this origin, so "back" never leaves SynerLink (for example to the Microsoft login).
 *
 * Fallback (browsers without the Navigation API): back = there is a previous entry in this tab;
 * forward = the person went back with these buttons and has not opened a new page since.
 * A browser gesture (swipe, hardware back) is not counted: forward then stays as it was.
 */
export interface NavigationLike {
  canGoBack?: boolean;
  canGoForward?: boolean;
}

export interface HistoryAvailability {
  back: boolean;
  forward: boolean;
}

export function historyAvailability(
  navigation: NavigationLike | null | undefined,
  historyLength: number,
  stepsBack: number
): HistoryAvailability {
  if (navigation && typeof navigation.canGoBack === 'boolean' && typeof navigation.canGoForward === 'boolean') {
    return { back: navigation.canGoBack, forward: navigation.canGoForward };
  }
  return { back: historyLength > 1, forward: stepsBack > 0 };
}

export type PendingMove = 'back' | 'forward' | null;

/**
 * Fallback counter of how many steps the person went back with the buttons. Called on every
 * route change: a move started by the buttons adjusts it, a gesture keeps it, a new page resets it.
 */
export function nextStepsBack(stepsBack: number, pending: PendingMove, fromPopState: boolean): number {
  if (pending === 'back') return stepsBack + 1;
  if (pending === 'forward') return Math.max(0, stepsBack - 1);
  if (fromPopState) return stepsBack;
  return 0;
}
