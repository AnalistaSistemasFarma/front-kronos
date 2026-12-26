/**
 * Phone bottom tab bar (2026-12-25, redesign of the chat list approved by Nicolás Rivera).
 *
 * Only the chat list uses it for now: Correo and Proyectos already have their own controls fixed to
 * the bottom of the phone, and an open conversation keeps its composer there.
 */
export const PHONE_TAB_BAR_QUERY = '(max-width: 767px)';

/** On <html> while the bar is on screen: hides the back / forward pills and reserves room (globals.css). */
export const PHONE_TAB_BAR_CLASS = 'phone-tab-bar';

export function isPhoneTabRoute(pathname: string | null | undefined): boolean {
  return (pathname ?? '').replace(/\/+$/, '') === '/process/chat';
}
