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

const TAB_ROOTS = new Set(['/process', '/process/chat', '/process/proyectos', '/process/reuniones', '/process/correo']);

/** The page a tab opens. The header shows no back arrow there: the tabs are the top level. */
export function isPhoneTabRoot(pathname: string | null | undefined): boolean {
  return TAB_ROOTS.has((pathname ?? '').replace(/\/+$/, ''));
}
