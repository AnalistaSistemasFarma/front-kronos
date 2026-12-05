'use client';

/**
 * FULL-SCREEN MICRO-INTERACTION when the person thanks an assistant
 * (2026-12-05, Nicolás Rivera, msg 47371): a brief (≤ 1.2 s) burst of soft
 * hearts and sparkles rising from the composer across the screen.
 *
 *   - Decoration only: a fixed layer with pointer-events none, removed when
 *     the animation ends. Transform and opacity only (GPU-friendly).
 *   - prefers-reduced-motion: no burst (the avatar gesture still shows).
 *   - At most once every 30 s per conversation.
 *   - No sound.
 *
 * The keyframes live in app/globals.css (.gratitude-burst).
 */
export const BURST_THROTTLE_MS = 30_000;
export const BURST_DURATION_MS = 1200;

const lastBurstByConversation = new Map<number | string, number>();

/** Throttle check (pure, exported for tests): true when a burst may run now and records it. */
export function takeBurstSlot(key: number | string, now = Date.now()): boolean {
  const last = lastBurstByConversation.get(key);
  if (last !== undefined && now - last < BURST_THROTTLE_MS) return false;
  lastBurstByConversation.set(key, now);
  return true;
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

const HEART =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.2 0 3.6 1.2 5.3 3.1 1.7-1.9 3.1-3.1 5.3-3.1 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21Z" fill="currentColor" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
const SPARKLE =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 Q12 12 22 12 Q12 12 12 22 Q12 12 2 12 Q12 12 12 2Z" fill="currentColor" stroke="#111" stroke-width="1.2" stroke-linejoin="round"/></svg>';

/**
 * Runs the burst from `origin` (viewport coordinates, usually the send button).
 * Returns false when it did not run (throttled, reduced motion or no DOM).
 */
export function gratitudeBurst(conversationKey: number | string, origin: { x: number; y: number }): boolean {
  if (typeof document === 'undefined' || prefersReducedMotion()) return false;
  if (!takeBurstSlot(conversationKey)) return false;

  const layer = document.createElement('div');
  layer.className = 'gratitude-burst';
  layer.setAttribute('aria-hidden', 'true');
  layer.dataset.testid = 'gratitude-burst';

  const height = window.innerHeight || 800;
  const width = window.innerWidth || 400;
  const count = width < 600 ? 14 : 22;
  for (let i = 0; i < count; i += 1) {
    const piece = document.createElement('span');
    const sparkle = i % 4 === 3;
    piece.className = `gratitude-burst__piece${sparkle ? ' gratitude-burst__piece--sparkle' : ''}`;
    piece.innerHTML = sparkle ? SPARKLE : HEART;
    // Fan out upwards, mostly towards the center of the screen.
    const spread = (Math.random() - 0.5) * Math.min(width, 900) * 0.9 + (width / 2 - origin.x) * 0.35;
    const rise = height * (0.45 + Math.random() * 0.5);
    const size = 14 + Math.random() * 16;
    piece.style.left = `${origin.x - size / 2}px`;
    piece.style.top = `${origin.y - size / 2}px`;
    piece.style.width = `${size}px`;
    piece.style.height = `${size}px`;
    piece.style.setProperty('--dx', `${spread.toFixed(0)}px`);
    piece.style.setProperty('--dy', `${(-rise).toFixed(0)}px`);
    piece.style.setProperty('--rot', `${((Math.random() - 0.5) * 50).toFixed(0)}deg`);
    piece.style.animationDelay = `${Math.round(Math.random() * 180)}ms`;
    piece.style.animationDuration = `${BURST_DURATION_MS - 200}ms`;
    layer.appendChild(piece);
  }
  document.body.appendChild(layer);
  window.setTimeout(() => layer.remove(), BURST_DURATION_MS + 100);
  return true;
}
