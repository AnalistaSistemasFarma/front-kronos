/**
 * Phone bottom tab bar (2026-12-25).
 *
 * It is on in EVERY page of the signed-in layout (app/(hub)/layout.tsx): the header draws it, so a new
 * page gets it without any change. The exclusions are short and live in one place each:
 *   - pages outside that layout: landing, login, password change, company choice, supplier and employee
 *     portals, external forms and signatures, elections (they have no header either);
 *   - an open full-screen conversation (`html.chat-inmersivo`) and the open keyboard
 *     (`html.teclado-abierto`): phoneTabBar.module.css;
 *   - printing: phoneTabBar.module.css.
 *
 * Anything fixed or sticky at the bottom of a page adds `var(--phone-tab-bar-h, 0px)` (app/globals.css). The
 * variable already includes the safe area and is unset when the bar is not on screen, and inside modals and
 * drawers, which cover the bar.
 */
export const PHONE_TAB_BAR_QUERY = '(max-width: 767px)';

/** On <html> while the bar is mounted: reserves its room (globals.css). */
export const PHONE_TAB_BAR_CLASS = 'phone-tab-bar';

/**
 * Left to right. The person's assistant is always in the exact center: two halves of the same width at its
 * sides. Then «Reuniones» leaves the bar if there is «Correo» (phoneTabBar.module.css); it is in the side menu.
 */
export const PHONE_TAB_ORDER = { home: 0, chat: 1, agent: 2, projects: 3, meetings: 4, mail: 5 } as const;

/** Not meetings: its tab is not always in the bar. */
const TAB_ROOTS = new Set(['/process', '/process/chat', '/process/proyectos', '/process/correo']);

/** Pages with their own back arrow under the header: one arrow is enough. */
const OWN_BACK_ARROW = /^\/process\/proyectos\/\d+$/;

/** The header shows a back arrow, except in the page a tab opens (the top level) and where the page has its own. */
export function hasPhoneBackArrow(pathname: string | null | undefined): boolean {
  const path = (pathname ?? '').replace(/\/+$/, '');
  return path !== '' && !TAB_ROOTS.has(path) && !OWN_BACK_ARROW.test(path);
}
