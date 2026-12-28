import { useEffect } from 'react';

/** Less than this is a browser bar, not a keyboard. */
const KEYBOARD_MIN = 150;

/**
 * Part of the screen the keyboard leaves free, in CSS variables of <html> while the form is open. The keyboard of a
 * phone does not change `dvh`, so without this the button at the bottom stays under it.
 */
export function useVisibleArea(active: boolean) {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!active || !viewport) return;
    const root = document.documentElement;
    const update = () => {
      // Pinch zoom also shrinks the visual viewport, and it is not a keyboard.
      if (viewport.scale > 1.01) return;
      root.style.setProperty('--form-height', `${Math.round(viewport.height)}px`);
      root.style.setProperty('--form-top', `${Math.round(viewport.offsetTop)}px`);
      const keyboard = root.clientHeight - viewport.height > KEYBOARD_MIN;
      root.toggleAttribute('data-form-keyboard', keyboard);
      const focused = document.activeElement;
      if (keyboard && focused?.closest('[data-request-form]')) focused.scrollIntoView({ block: 'nearest' });
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      root.style.removeProperty('--form-height');
      root.style.removeProperty('--form-top');
      root.removeAttribute('data-form-keyboard');
    };
  }, [active]);
}
