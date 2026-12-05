'use client';

/**
 * FULL-SCREEN MICRO-INTERACTION when the person thanks an assistant.
 *
 * 2026-12-05 (Nicolás Rivera, msg 47381): the first version (hearts and
 * sparkles across the screen) was «not formal»; he asked for «something like
 * 🎉 or a thumbs-up». Now it is a brief, professional celebration:
 *
 *   - 'confetti' (default): a small 🎉 burst of a few neutral-colored pieces
 *     from the send button, under 1 s, low opacity.
 *   - 'thumbs-up': a single clean 👍 that pops up from the send button.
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

/** The same clean thumbs-up as the avatar prop (lib/avatar/state-versions.ts), black Notion line. */
const THUMBS_UP =
  '<svg viewBox="0 0 200 200" aria-hidden="true" stroke="#111" stroke-linecap="round" stroke-linejoin="round">' +
  '<rect x="22" y="92" width="40" height="88" rx="8" fill="#111" stroke-width="10"/>' +
  '<path d="M62 98 L90 62 C98 50 100 36 98 24 C97 12 112 6 122 14 C134 24 132 50 124 80 L164 80 C180 80 186 96 174 102 C188 106 188 124 172 127 C186 132 184 150 168 152 C180 158 176 176 158 176 L62 176 Z" fill="#fff" stroke-width="10"/>' +
  '<path d="M138 102 L172 102 M140 127 L170 127 M142 152 L166 152" fill="none" stroke-width="8"/>' +
  '</svg>';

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

function thumbsUpPiece(layer: HTMLElement, origin: { x: number; y: number }) {
  const size = 34;
  const piece = document.createElement('span');
  piece.className = 'gratitude-burst__thumb';
  piece.innerHTML = THUMBS_UP;
  piece.style.left = `${origin.x - size / 2}px`;
  piece.style.top = `${origin.y - size / 2}px`;
  piece.style.width = `${size}px`;
  piece.style.height = `${size}px`;
  piece.style.animationDuration = `${BURST_DURATION_MS - 60}ms`;
  layer.appendChild(piece);
}

/**
 * Runs the celebration from `origin` (viewport coordinates, usually the send
 * button). Returns false when it did not run (throttled, reduced motion or no DOM).
 */
export function gratitudeBurst(
  conversationKey: number | string,
  origin: { x: number; y: number },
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
