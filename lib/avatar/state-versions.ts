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
 *   - grateful:  a clean thumbs-up 👍 that pops in and holds (the person just
 *                thanked it). Formal on purpose: no blush, no hearts and the
 *                usual face (Nicolás, 2026-12-05 msg 47381: «no es formal…
 *                algo como 🎉 o pulgar arriba»).
 *
 * The eyes never change (Nicolás, 2026-12-05: «the eyes it has are usually
 * the ideal ones»); the thought bubble was replaced by sparkles at his request.
 *
 * Generated on the fly (like the regular avatar): no stored images and no
 * external services. The animations are CSS inside the SVG; with «reduce
 * motion» they stay still. Everything stays inside the avatar circle
 * (radius ~470 on the 980 canvas) so the round crop does not cut it.
 */

/** Open and half-open mouths of the speaking loop (happy* only: assistants always smile). */
const SPEAKING_MOUTHS = ['happy05', 'happy08'] as const;

export function configForState(config: AvatarConfig, state: AvatarState): AvatarConfig {
  switch (state) {
    case 'thinking':
      return { ...config, mouth: 'happy13' };
    case 'writing':
      return { ...config, mouth: 'happy01' };
    case 'analyzing':
      return { ...config, mouth: 'happy13', glasses: config.glasses ?? 'variant05' };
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
@keyframes as-thumb { 0% { opacity: 0; transform: translate(0, 60px) scale(.3) rotate(-18deg) } 60% { opacity: 1; transform: translate(0, -8px) scale(1.12) rotate(4deg) } 100% { opacity: 1; transform: none } }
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

/**
 * A clean thumbs-up 👍 in the same black Notion line as the other props: white
 * hand, black cuff, finger lines. It pops in once (≈ 0.5 s) and then holds while
 * the state lasts (lib/chat/agent-grateful.ts). With «reduce motion» it is just
 * there, without the pop.
 */
export function thumbsUp(): string {
  return `<g class="as" transform="translate(585 520) scale(1.65)"><g style="transform-box: fill-box; transform-origin: 50% 100%; animation: as-thumb .5s cubic-bezier(.3, 1.4, .5, 1) both">
  <rect x="22" y="92" width="40" height="88" rx="8" fill="#111" stroke-width="10" ${STROKE}/>
  <path d="M62 98 L90 62 C98 50 100 36 98 24 C97 12 112 6 122 14 C134 24 132 50 124 80 L164 80 C180 80 186 96 174 102 C188 106 188 124 172 127 C186 132 184 150 168 152 C180 158 176 176 158 176 L62 176 Z"
        fill="#fff" stroke-width="10" ${STROKE}/>
  <path d="M138 102 L172 102 M140 127 L170 127 M142 152 L166 152" fill="none" stroke-width="8" ${STROKE}/>
</g></g>`;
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
  } else {
    const prop =
      state === 'thinking' ? sparkles() : state === 'writing' ? pencil() : state === 'grateful' ? thumbsUp() : magnifier();
    body = `${inner(base)}${prop}`;
  }
  return `${openingTag}${STYLE}${body}</svg>`;
}
