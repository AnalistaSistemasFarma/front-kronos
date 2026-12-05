import { composeAvatarSvg } from './compose';
import type { AvatarConfig } from './types';
import type { AvatarState } from './agent-states';

/**
 * AVATAR VERSIONS per state (2026-12-04): the SAME avatar (its Lorelei parts,
 * head and EYES) with the mouth of the state, plus an animated prop drawn with
 * the same black Notion-style stroke:
 *
 *   - thinking:  twinkling sparkles by the head;
 *   - writing:   a pencil that writes;
 *   - analyzing: reading glasses (when it has none) and a moving magnifier;
 *   - speaking:  the mouth opens and closes, with sound waves;
 *   - grateful:  happy closed eyes (^ ^), a bigger smile, a small blush and
 *                little hearts floating up (the person just thanked it).
 *
 * The eyes never change (Nicolás, 2026-12-05: «the eyes it has are usually
 * the ideal ones»), EXCEPT in grateful, where he asked for closed happy eyes
 * (msg 47371); the thought bubble was replaced by sparkles at his request.
 *
 * Generated on the fly (like the regular avatar): no stored images and no
 * external services. The animations are CSS inside the SVG; with «reduce
 * motion» they stay still. Everything stays inside the avatar circle
 * (radius ~470 on the 980 canvas) so the round crop does not cut it.
 */

/** Open and half-open mouths of the speaking loop (happy* only: assistants always smile). */
const SPEAKING_MOUTHS = ['happy05', 'happy08'] as const;

/**
 * Grateful face: Lorelei's closed eyes «variant19» (a ∪ ∪ smile-line) turned
 * upside down so they read as ^ ^, and the wide open smile «happy06».
 * GRATEFUL_EYES_PATH is how that eyes drawing starts in Lorelei 9.4.3 (pinned
 * in package.json); if a future version changes it, the eyes simply stay ∪ ∪.
 */
export const GRATEFUL_EYES = 'variant19';
export const GRATEFUL_MOUTH = 'happy06';
const GRATEFUL_EYES_PATH = '<path d="M623 498c';
/** Mirror line of the eyes (2 × their vertical center on the 980 canvas). */
const EYES_FLIP_Y = 1044;

export function configForState(config: AvatarConfig, state: AvatarState): AvatarConfig {
  switch (state) {
    case 'thinking':
      return { ...config, mouth: 'happy13' };
    case 'writing':
      return { ...config, mouth: 'happy01' };
    case 'analyzing':
      return { ...config, mouth: 'happy13', glasses: config.glasses ?? 'variant05' };
    case 'grateful':
      return { ...config, eyes: GRATEFUL_EYES, mouth: GRATEFUL_MOUTH };
    default:
      return config;
  }
}

const STROKE = 'stroke="#111" stroke-linecap="round" stroke-linejoin="round"';

const STYLE = `<style>
@media (prefers-reduced-motion: reduce) { .as * { animation: none !important; } }
@keyframes as-spark { 0%, 100% { opacity: .25; transform: scale(.7) } 50% { opacity: 1; transform: scale(1) } }
@keyframes as-pencil { 0%, 100% { transform: translate(0, 0) } 50% { transform: translate(-46px, 10px) } }
@keyframes as-line { 0% { stroke-dashoffset: 260 } 80%, 100% { stroke-dashoffset: 0 } }
@keyframes as-lens { 0%, 100% { transform: translate(0, 0) } 33% { transform: translate(-40px, -26px) } 66% { transform: translate(22px, -40px) } }
@keyframes as-mouth { 0%, 49% { opacity: 1 } 50%, 100% { opacity: 0 } }
@keyframes as-wave { 0%, 100% { opacity: .15 } 50% { opacity: 1 } }
@keyframes as-heart { 0% { opacity: 0; transform: translate(0, 40px) scale(.6) } 20% { opacity: 1 } 75% { opacity: 1 } 100% { opacity: 0; transform: translate(0, -70px) scale(1) } }
</style>`;

/** A four-point sparkle centered on (x, y), white halo so it shows on dark hair. */
function sparkle(x: number, y: number, r: number, delay: string): string {
  const d = `M${x} ${y - r} Q${x} ${y} ${x + r} ${y} Q${x} ${y} ${x} ${y + r} Q${x} ${y} ${x - r} ${y} Q${x} ${y} ${x} ${y - r} Z`;
  return `<path d="${d}" fill="#111" stroke="#fff" stroke-width="14" stroke-linejoin="round" paint-order="stroke"
    style="transform-box: fill-box; transform-origin: center; animation: as-spark 1.6s ${delay} ease-in-out infinite"/>`;
}

function sparkles(): string {
  return `<g class="as">${sparkle(720, 250, 64, '0s')}${sparkle(838, 170, 46, '.4s')}${sparkle(842, 322, 36, '.8s')}</g>`;
}

function pencil(): string {
  return `<g class="as" transform="translate(-70 -60)">
  <path d="M600 880 C640 860 660 900 700 880 C740 860 760 900 800 880" fill="none" stroke-width="16" ${STROKE}
        stroke-dasharray="260" style="animation: as-line 1.6s infinite"/>
  <g style="animation: as-pencil 1.6s ease-in-out infinite">
    <g transform="rotate(35 800 760)">
      <rect x="772" y="560" width="56" height="200" rx="8" fill="#fff" stroke-width="16" ${STROKE}/>
      <rect x="772" y="560" width="56" height="40" rx="8" fill="#111"/>
      <path d="M772 760 L800 830 L828 760 Z" fill="#fff" stroke-width="16" ${STROKE}/>
      <path d="M792 810 L800 830 L808 810 Z" fill="#111"/>
    </g>
  </g>
</g>`;
}

function magnifier(): string {
  return `<g class="as" transform="translate(-175 -165) scale(1.18)"><g style="animation: as-lens 2.4s ease-in-out infinite">
  <line x1="815" y1="815" x2="900" y2="900" stroke-width="44" ${STROKE}/>
  <circle cx="760" cy="760" r="85" fill="#fff" fill-opacity=".55" stroke-width="22" ${STROKE}/>
  <path d="M715 735 A55 55 0 0 1 745 705" fill="none" stroke-width="12" ${STROKE}/>
</g></g>`;
}

function soundWaves(): string {
  return `<g class="as" fill="none" stroke-width="18" ${STROKE}>
  <path d="M760 560 A70 70 0 0 1 760 680" style="animation: as-wave .9s infinite"/>
  <path d="M810 520 A120 120 0 0 1 810 720" style="animation: as-wave .9s .15s infinite"/>
  <path d="M860 480 A170 170 0 0 1 860 760" style="animation: as-wave .9s .3s infinite"/>
</g>`;
}

/** A small heart centered on (x, y), Notion-style black stroke. */
function heart(x: number, y: number, r: number, delay: string): string {
  const d = `M${x} ${y + r * 0.9} C${x - r * 1.7} ${y - r * 0.2} ${x - r * 0.75} ${y - r * 1.45} ${x} ${y - r * 0.5} C${x + r * 0.75} ${y - r * 1.45} ${x + r * 1.7} ${y - r * 0.2} ${x} ${y + r * 0.9} Z`;
  return `<path d="${d}" fill="#ff7a93" stroke-width="14" ${STROKE}
    style="transform-box: fill-box; transform-origin: center; animation: as-heart 2.4s ${delay} ease-out infinite"/>`;
}

function hearts(): string {
  return `<g class="as">${heart(760, 250, 58, '0s')}${heart(860, 360, 40, '.8s')}${heart(680, 150, 34, '1.6s')}${sparkle(860, 200, 34, '.4s')}</g>`;
}

/** Soft blush on both cheeks, in the face's own coordinates (so it follows `flip`). */
const BLUSH = `<g fill="#ff8fa3" opacity=".45"><ellipse cx="420" cy="590" rx="52" ry="26"/><ellipse cx="660" cy="578" rx="38" ry="21"/></g>`;

/** Turns the closed eyes upside down (∪ ∪ → ^ ^) and adds the blush right after them. */
function gratefulFace(svg: string): string {
  const start = svg.indexOf(GRATEFUL_EYES_PATH);
  if (start < 0) return svg;
  const end = svg.indexOf('/>', start) + 2;
  return `${svg.slice(0, start)}<g transform="matrix(1 0 0 -1 0 ${EYES_FLIP_Y})">${svg.slice(start, end)}</g>${BLUSH}${svg.slice(end)}`;
}

/** Strips the outer <svg …> tag to nest one drawing inside another. */
function inner(svg: string): string {
  return svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
}

export function composeAvatarStateSvg(config: AvatarConfig, state: AvatarState, opts: { title?: string } = {}): string {
  if (state === 'idle') return composeAvatarSvg(config, opts);

  const base = composeAvatarSvg(configForState(config, state), opts);
  const openingTag = /^[\s\S]*?<svg[^>]*>/.exec(base)?.[0] ?? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 980 980">';

  let body: string;
  if (state === 'speaking') {
    // Two frames of the same avatar, open and half-open mouth, alternating.
    const [open, half] = SPEAKING_MOUTHS.map((m) => inner(composeAvatarSvg({ ...config, mouth: m })));
    body = `<g>${half}</g><g class="as"><g style="animation: as-mouth .36s steps(1) infinite">${open}</g></g>${soundWaves()}`;
  } else if (state === 'grateful') {
    body = `${inner(gratefulFace(base))}${hearts()}`;
  } else {
    const prop = state === 'thinking' ? sparkles() : state === 'writing' ? pencil() : magnifier();
    body = `${inner(base)}${prop}`;
  }
  return `${openingTag}${STYLE}${body}</svg>`;
}
