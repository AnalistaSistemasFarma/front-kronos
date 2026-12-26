/**
 * Phone bottom tab bar (2026-12-25, redesign of the chat list approved by Nicolás Rivera).
 *
 * It is on in the main page of each of its tabs. Detail pages (a project, a full-screen conversation)
 * keep their own bottom controls. Anything fixed to the bottom of a tab page adds
 * `var(--phone-tab-bar-h, 0px)` (globals.css), which is 0 when the bar is not on screen.
 */
export const PHONE_TAB_BAR_QUERY = '(max-width: 767px)';

/** On <html> while the bar is on screen: hides the back / forward pills and reserves room (globals.css). */
export const PHONE_TAB_BAR_CLASS = 'phone-tab-bar';

const TAB_ROUTES = new Set(['/process/chat', '/process/proyectos', '/process/reuniones', '/process/correo']);

export function isPhoneTabRoute(pathname: string | null | undefined): boolean {
  return TAB_ROUTES.has((pathname ?? '').replace(/\/+$/, ''));
}
