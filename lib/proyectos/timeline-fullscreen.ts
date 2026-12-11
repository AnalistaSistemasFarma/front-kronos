/**
 * Full screen of the project timelines (2026-12-10, Nicolás Rivera, SynerLink prod conv 1 msg 50739:
 * "que se pueda poner en pantalla completa").
 *
 * Two modes:
 *   - 'native': the browser Fullscreen API on the timeline container (ESC exits, the browser does it);
 *   - 'overlay': a fixed, full-viewport layer (100dvh). Used where the Fullscreen API does not work
 *     for a non-video element (Safari on iPhone) or when the request is refused.
 *
 * Pure logic over minimal document/element shapes (no React), so the tests run in Node.
 */
export type FullscreenMode = 'native' | 'overlay';

/** The parts of HTMLElement this module uses (standard and WebKit-prefixed). */
export interface FullscreenElementLike {
  requestFullscreen?: (options?: { navigationUI?: 'hide' | 'show' | 'auto' }) => Promise<void>;
  webkitRequestFullscreen?: () => void;
}

/** The parts of Document this module uses. */
export interface FullscreenDocumentLike {
  fullscreenEnabled?: boolean;
  webkitFullscreenEnabled?: boolean;
  fullscreenElement?: unknown;
  webkitFullscreenElement?: unknown;
  exitFullscreen?: () => Promise<void>;
  webkitExitFullscreen?: () => void;
}

/** Whether the element can go native full screen in this browser. */
export function supportsNativeFullscreen(doc: FullscreenDocumentLike, el: FullscreenElementLike): boolean {
  const enabled = doc.fullscreenEnabled === true || doc.webkitFullscreenEnabled === true;
  return enabled && (typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function');
}

/** The element currently in native full screen (or null). */
export function nativeFullscreenElement(doc: FullscreenDocumentLike): unknown {
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

/**
 * Enters full screen: native when supported and granted, otherwise the overlay. Never throws.
 * Returns the mode that is now active.
 */
export async function enterFullscreen(doc: FullscreenDocumentLike, el: FullscreenElementLike): Promise<FullscreenMode> {
  if (!supportsNativeFullscreen(doc, el)) return 'overlay';
  try {
    if (typeof el.requestFullscreen === 'function') await el.requestFullscreen({ navigationUI: 'hide' });
    else el.webkitRequestFullscreen?.();
    return 'native';
  } catch {
    return 'overlay';
  }
}

/** Leaves native full screen when it is on (the overlay is just state). Never throws. */
export async function exitFullscreen(doc: FullscreenDocumentLike): Promise<void> {
  if (!nativeFullscreenElement(doc)) return;
  try {
    if (typeof doc.exitFullscreen === 'function') await doc.exitFullscreen();
    else doc.webkitExitFullscreen?.();
  } catch {
    /* already out */
  }
}

/**
 * ESC closes the OVERLAY (native full screen exits by itself), except when the key belongs to
 * something open on top: a dialog, or an open dropdown/combobox (that ESC closes that first).
 */
export function overlayClosesOnKey(
  e: { key: string; defaultPrevented?: boolean; target?: unknown },
  dialogOpen: boolean
): boolean {
  if (e.key !== 'Escape' || e.defaultPrevented || dialogOpen) return false;
  const t = e.target as { closest?: (selector: string) => unknown } | null | undefined;
  if (t && typeof t.closest === 'function' && t.closest('[role="dialog"],[aria-expanded="true"]')) return false;
  return true;
}
