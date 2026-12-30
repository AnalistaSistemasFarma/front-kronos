import { readUiPreference } from '../../components/ui/useUiPreference';
import { CELEBRATION_LEVELS, celebrates, normalizeCelebration, type CelebrationAction, type CelebrationPrefs } from './celebration';
import { PREF_CELEBRATION } from './preferences';

const SIZE = 26;
const FRAMES = 24;
/** Longer than the slowest piece. */
const LIFE_MS = 1700;
let current: HTMLElement | null = null;

const asksForLessMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Path of one emoji: thrown up with a small lean and then pulled down. */
function path(degrees: number): Keyframe[] {
  const angle = (degrees * Math.PI) / 180;
  const turn = (Math.random() - 0.5) * 340;
  const frames: Keyframe[] = [];
  let speed = 15 + Math.random() * 13;
  let x = 0;
  let y = 0;
  let fall = 0;
  for (let frame = 0; frame <= FRAMES; frame++) {
    frames.push({
      transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${((turn * frame) / FRAMES).toFixed(0)}deg) scale(${frame ? 1 : 0.5})`,
      opacity: frame > 17 ? (FRAMES - frame) / 7 : 1,
    });
    for (let step = 0; step < 3; step++) {
      x += Math.cos(angle) * speed * 0.72;
      y += fall - Math.sin(angle) * speed * 0.72;
      speed *= 0.92;
      fall += 0.14;
    }
  }
  return frames;
}

/**
 * Throws the emojis over the page. The layer takes no click, screen readers skip it and it removes itself.
 * False when nothing moves: the person asks for less motion or another one is still on the screen.
 */
export function throwEmojis(prefs: CelebrationPrefs, origin?: DOMRect): boolean {
  if (current || asksForLessMotion()) return false;
  const left = origin ? origin.left + origin.width / 2 : window.innerWidth / 2;
  const top = origin ? origin.top + origin.height / 2 : window.innerHeight * 0.55;
  // Near a side of the window they lean towards the middle.
  const lean = left > window.innerWidth * 0.75 ? 24 : left < window.innerWidth * 0.25 ? -24 : 0;

  const layer = document.createElement('div');
  current = layer;
  setTimeout(() => {
    layer.remove();
    current = null;
  }, LIFE_MS);
  layer.setAttribute('aria-hidden', 'true');
  layer.dataset.celebration = '';
  // Above everything, also the notices.
  layer.style.cssText = 'position:fixed;inset:0;z-index:10000;pointer-events:none;overflow:hidden;contain:strict';
  const pieces = Array.from({ length: CELEBRATION_LEVELS[prefs.level] }, (_, i) => {
    const piece = document.createElement('span');
    piece.textContent = prefs.emojis[i % prefs.emojis.length];
    piece.style.cssText = `position:absolute;left:${left - SIZE / 2}px;top:${top - SIZE / 2}px;font:${SIZE}px/1 "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
    return piece;
  });
  layer.append(...pieces);
  document.body.append(layer);
  for (const piece of pieces) {
    piece.animate(path(90 + lean + (Math.random() - 0.5) * 62), { duration: 1300 + Math.random() * 300, fill: 'forwards' });
  }
  return true;
}

/**
 * Celebrates an action of the person. Call it only after the server confirms it. The caller does not
 * wait for it, and a failure here never reaches the action. If the choice of the person cannot be read, nothing appears.
 */
export function celebrate(action: CelebrationAction): void {
  void readUiPreference(PREF_CELEBRATION)
    .then((saved) => {
      const prefs = normalizeCelebration(saved);
      if (celebrates(prefs, action)) throwEmojis(prefs);
    })
    .catch(() => undefined);
}
