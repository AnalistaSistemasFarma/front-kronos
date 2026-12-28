'use client';

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { anchoredScroll, clampZoom, type ZoomRange } from '../../../lib/chat/viewer-zoom';

const TAP_MOVE = 12;
const DOUBLE_TAP_MS = 300;
const SWIPE = 60;

type Options = {
  zoom: number;
  range: ZoomRange;
  onZoom: (zoom: number) => void;
  /** One finger tap: brings the zoom control back. */
  onTap?: () => void;
  /** Sideways swipe at 100 %: -1 previous, 1 next. */
  onSwipe?: (direction: 1 | -1) => void;
};

/**
 * Pinch and double tap over a scrolling box. The page itself must not zoom
 * (the bars would leave the screen), so two-finger moves are handled here and
 * the browser's own zoom is cancelled. The point between the fingers stays put.
 */
export function useTouchZoom(ref: RefObject<HTMLElement | null>, options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const focal = useRef<{ x: number; y: number } | null>(null);
  const size = useRef({ w: 0, h: 0 });

  // After the new size is laid out: keep the focal point under the fingers.
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const before = size.current;
    const after = { w: box.scrollWidth, h: box.scrollHeight };
    const point = focal.current ?? { x: box.clientWidth / 2, y: box.clientHeight / 2 };
    if (before.w && before.h) {
      box.scrollLeft = anchoredScroll(box.scrollLeft, point.x, before.w, after.w);
      box.scrollTop = anchoredScroll(box.scrollTop, point.y, before.h, after.h);
    }
    size.current = after;
  }, [ref, options.zoom]);

  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    let pinch: { distance: number; zoom: number } | null = null;
    let start: { x: number; y: number; moved: boolean } | null = null;
    let lastTap: { x: number; y: number; at: number } | null = null;

    const setZoom = (zoom: number, x: number, y: number) => {
      const next = clampZoom(zoom, latest.current.range);
      const rect = box.getBoundingClientRect();
      focal.current = { x: x - rect.left, y: y - rect.top };
      // Pages may have loaded since the last zoom: measure right before it.
      size.current = { w: box.scrollWidth, h: box.scrollHeight };
      latest.current.onZoom(next);
    };
    const gap = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

    const onStart = (event: TouchEvent) => {
      if (event.touches.length === 2) {
        event.preventDefault();
        pinch = { distance: Math.max(1, gap(event.touches)), zoom: latest.current.zoom };
        start = null;
        lastTap = null;
      } else if (event.touches.length === 1 && !pinch) {
        start = { x: event.touches[0].clientX, y: event.touches[0].clientY, moved: false };
      }
    };
    const onMove = (event: TouchEvent) => {
      if (pinch && event.touches.length === 2) {
        event.preventDefault();
        const [a, b] = [event.touches[0], event.touches[1]];
        setZoom((pinch.zoom * gap(event.touches)) / pinch.distance, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
        return;
      }
      const t = event.touches[0];
      if (start && Math.hypot(t.clientX - start.x, t.clientY - start.y) > TAP_MOVE) start.moved = true;
    };
    const onEnd = (event: TouchEvent) => {
      if (pinch) {
        if (event.touches.length === 0) pinch = null;
        return;
      }
      const begun = start;
      start = null;
      const t = event.changedTouches[0];
      if (!begun || !t) return;
      if (begun.moved) {
        const dx = t.clientX - begun.x;
        const dy = t.clientY - begun.y;
        if (latest.current.zoom === 1 && Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(dy) * 1.5) {
          latest.current.onSwipe?.(dx > 0 ? -1 : 1);
        }
        return;
      }
      if (lastTap && event.timeStamp - lastTap.at < DOUBLE_TAP_MS && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < 30) {
        // Also stops the double click the browser would send after it.
        event.preventDefault();
        lastTap = null;
        setZoom(latest.current.zoom > 1 ? 1 : 2, t.clientX, t.clientY);
        return;
      }
      lastTap = { x: t.clientX, y: t.clientY, at: event.timeStamp };
      latest.current.onTap?.();
    };
    const onCancel = () => {
      pinch = null;
      start = null;
    };
    // Safari's own pinch.
    const stop = (event: Event) => event.preventDefault();

    box.addEventListener('touchstart', onStart, { passive: false });
    box.addEventListener('touchmove', onMove, { passive: false });
    box.addEventListener('touchend', onEnd, { passive: false });
    box.addEventListener('touchcancel', onCancel);
    box.addEventListener('gesturestart', stop);
    return () => {
      box.removeEventListener('touchstart', onStart);
      box.removeEventListener('touchmove', onMove);
      box.removeEventListener('touchend', onEnd);
      box.removeEventListener('touchcancel', onCancel);
      box.removeEventListener('gesturestart', stop);
    };
  }, [ref]);

  /** Buttons and keyboard zoom around the middle, not where the last pinch was. */
  const zoomFromCenter = () => {
    const box = ref.current;
    focal.current = null;
    if (box) size.current = { w: box.scrollWidth, h: box.scrollHeight };
  };
  return { zoomFromCenter };
}
