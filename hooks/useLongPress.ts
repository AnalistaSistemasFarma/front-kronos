'use client';

import { useCallback, useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';

const HOLD_MS = 450;
const MOVE_PX = 10;
/** The click of a release arrives just after `pointerup`. */
const RELEASE_CLICK_MS = 350;

/**
 * Drops the click of the finger (or button) that made the long press. It can land on whatever opened under it,
 * for example a row of the sheet, so it is stopped in the window until the release is over.
 */
function swallowReleaseClick() {
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const released = () => {
    window.removeEventListener('pointerup', released, true);
    window.removeEventListener('pointercancel', released, true);
    setTimeout(() => window.removeEventListener('click', swallow, true), RELEASE_CLICK_MS);
  };
  window.addEventListener('click', swallow, true);
  window.addEventListener('pointerup', released, true);
  window.addEventListener('pointercancel', released, true);
}

/**
 * Long press on a link or a button, for touch, mouse and pen. The menu key, Shift+F10 and the right button do
 * the same (`contextmenu`).
 *
 * The iOS preview and text selection are turned off with CSS (`-webkit-touch-callout`, `user-select`) and
 * `draggable={false}` on the element. A picture inside needs `pointer-events: none`: it has its own native drag.
 */
export function useLongPress(onLongPress: (() => void) | null) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef({ x: 0, y: 0 });
  /** A finger or button is down on the element. */
  const pressed = useRef(false);

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);

  if (!onLongPress) return {};
  const fire = () => {
    cancel();
    if (pressed.current) swallowReleaseClick();
    pressed.current = false;
    onLongPress();
  };
  const release = () => {
    cancel();
    pressed.current = false;
  };
  return {
    onPointerDown: (event: PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary) return;
      cancel();
      pressed.current = true;
      start.current = { x: event.clientX, y: event.clientY };
      timer.current = setTimeout(fire, HOLD_MS);
    },
    onPointerMove: (event: PointerEvent) => {
      if (Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > MOVE_PX) cancel();
    },
    onPointerUp: release,
    onPointerLeave: release,
    onPointerCancel: release,
    onContextMenu: (event: MouseEvent) => {
      event.preventDefault();
      // Android sends it in the middle of a long press; the timer may have opened the sheet already.
      if (event.nativeEvent instanceof window.PointerEvent && event.nativeEvent.pointerType === 'touch' && !pressed.current) return;
      fire();
    },
  };
}
