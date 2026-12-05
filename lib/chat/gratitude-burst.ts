'use client';

import { thumbsUpSvg } from '../avatar/thumbs-up';

/**
 * FULL-SCREEN MICRO-INTERACTION when the person thanks an assistant.
 *
 * 2026-12-05 (Nicolás Rivera, msg 47381): the first version (hearts and
 * sparkles across the screen) was «not formal»; he asked for «something like
 * 🎉 or a thumbs-up». Now it is a brief, professional celebration:
 *
 *   - 'confetti' (default): a small 🎉 burst of a few neutral-colored pieces
 *     from the send button, under 1 s, low opacity.
 *   - 'thumbs-up': the line 👍 of the avatar (lib/avatar/thumbs-up.ts),
 *     with entry, short bob and exit above the send button.
 *
 * Switch between them with GRATITUDE_CELEBRATION (one constant).
 *
 *   - Decoration only: a fixed layer with pointer-events none, removed when
 *     the animation ends. Transform and opacity only (GPU-friendly).
 *   - prefers-reduced-motion: no burst (the avatar gesture still shows).
 *   - At most once every 30 s per conversation.
 *   - No sound.
 *
 * The keyframes live in app/globals.css (.gratitude-burst).
 */
export type GratitudeCelebration = 'confetti' | 'thumbs-up';

/** THE switch: which celebration runs when someone thanks an assistant. */
export const GRATITUDE_CELEBRATION: GratitudeCelebration = 'confetti';

export const BURST_THROTTLE_MS = 30_000;
/** Whole celebration, including the stagger: always under 1 s. */
export const BURST_DURATION_MS = 900;
const PIECE_MS = 720;
const MAX_DELAY_MS = 120;

/** Brand-neutral confetti colors (blue, teal, gold, slate): no pink. */
export const CONFETTI_COLORS = ['#3b6fb6', '#2f9e8f', '#d4a72c', '#7a8699'] as const;

/** Number of confetti pieces: few on purpose (subtle), a couple more on wide screens. */
export function confettiCount(viewportWidth: number): number {
  return viewportWidth < 600 ? 10 : 14;
}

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

function confettiPieces(layer: HTMLElement, origin: { x: number; y: number }, width: number) {
  const count = confettiCount(width);
  for (let i = 0; i < count; i += 1) {
    const piece = document.createElement('span');
    const round = i % 3 === 2;
    piece.className = `gratitude-burst__confetti${round ? ' gratitude-burst__confetti--dot' : ''}`;
    // A fan upwards (between ~200° and ~340°), short reach: a small pop, not a rain.
    const angle = Math.PI * (1.1 + (0.8 * i) / Math.max(1, count - 1)) + (Math.random() - 0.5) * 0.25;
    const reach = 70 + Math.random() * 70;
    const w = round ? 6 : 5 + Math.random() * 3;
    const h = round ? 6 : 9 + Math.random() * 4;
    piece.style.left = `${origin.x - w / 2}px`;
    piece.style.top = `${origin.y - h / 2}px`;
    piece.style.width = `${w.toFixed(1)}px`;
    piece.style.height = `${h.toFixed(1)}px`;
    piece.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
    piece.style.setProperty('--dx', `${(Math.cos(angle) * reach).toFixed(0)}px`);
    piece.style.setProperty('--dy', `${(Math.sin(angle) * reach).toFixed(0)}px`);
    piece.style.setProperty('--rot', `${((Math.random() - 0.5) * 540).toFixed(0)}deg`);
    piece.style.animationDelay = `${Math.round(Math.random() * MAX_DELAY_MS)}ms`;
    piece.style.animationDuration = `${PIECE_MS}ms`;
    layer.appendChild(piece);
  }
}

/**
 * The approved line thumbs-up (lib/avatar/thumbs-up.ts) just above the send
 * button: entry 350 ms (rises with a slight overshoot), a 300 ms tic (hand
 * nudge + motion lines flicking on), exit 250 ms.
 * The phases are CSS (app/globals.css, .gratitude-burst__thumb).
 */
/** Distance from the origin (send button center) to just above the composer box. */
export function composerClearance(origin: { x: number; y: number; boxTop?: number }): number {
  const fromBox = origin.boxTop !== undefined ? origin.y - origin.boxTop : 30;
  return Math.max(30, fromBox) + 10;
}

function thumbsUpPiece(layer: HTMLElement, origin: { x: number; y: number; boxTop?: number }) {
  const size = 42;
  const piece = document.createElement('span');
  piece.className = 'gratitude-burst__thumb';
  piece.innerHTML = thumbsUpSvg();
  piece.style.left = `${origin.x - size / 2}px`;
  // Above the composer box, not over its border: the box top is about half
  // the button height above the button center, plus a small gap.
  const clearance = composerClearance(origin);
  piece.style.top = `${origin.y - clearance - size}px`;
  piece.style.width = `${size}px`;
  piece.style.height = `${size}px`;
  layer.appendChild(piece);
}

/**
 * Runs the celebration from `origin` (viewport coordinates, usually the send
 * button). Returns false when it did not run (throttled, reduced motion or no DOM).
 */
export function gratitudeBurst(
  conversationKey: number | string,
  origin: { x: number; y: number; boxTop?: number },
  kind: GratitudeCelebration = GRATITUDE_CELEBRATION
): boolean {
  if (typeof document === 'undefined' || prefersReducedMotion()) return false;
  if (!takeBurstSlot(conversationKey)) return false;

  const layer = document.createElement('div');
  layer.className = `gratitude-burst gratitude-burst--${kind}`;
  layer.setAttribute('aria-hidden', 'true');
  layer.dataset.testid = 'gratitude-burst';

  if (kind === 'thumbs-up') thumbsUpPiece(layer, origin);
  else confettiPieces(layer, origin, window.innerWidth || 400);

  document.body.appendChild(layer);
  window.setTimeout(() => layer.remove(), BURST_DURATION_MS + 60);
  return true;
}
