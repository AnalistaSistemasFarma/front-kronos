import { composeAvatarSvg } from './compose';
import type { AvatarConfig } from './types';
import type { AvatarState } from './agent-states';

/**
 * AVATAR VERSIONS per state (2026-12-04): the SAME avatar (its Lorelei parts
 * and head) with the eyes and mouth of the state, plus an animated prop drawn
 * with the same black Notion-style stroke:
 *
 *   - thinking:  looks aside and a thought bubble with pulsing dots appears;
 *   - writing:   looks down, focused, with a pencil that writes;
 *   - analyzing: attentive eyes, reading glasses (when it has none) and a moving magnifier;
 *   - speaking:  the mouth opens and closes, with sound waves.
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
      return { ...config, eyes: 'variant05', mouth: 'happy13' };
    case 'writing':
      return { ...config, eyes: 'variant03', mouth: 'happy01' };
    case 'analyzing':
      return { ...config, eyes: 'variant13', mouth: 'happy13', glasses: config.glasses ?? 'variant05' };
    default:
      return config;
  }
}

const STROKE = 'stroke="#111" stroke-linecap="round" stroke-linejoin="round"';

const STYLE = `<style>
@media (prefers-reduced-motion: reduce) { .as * { animation: none !important; } }
@keyframes as-dot { 0%, 70%, 100% { opacity: .2 } 25% { opacity: 1 } }
@keyframes as-pencil { 0%, 100% { transform: translate(0, 0) } 50% { transform: translate(-46px, 10px) } }
@keyframes as-line { 0% { stroke-dashoffset: 260 } 80%, 100% { stroke-dashoffset: 0 } }
@keyframes as-lens { 0%, 100% { transform: translate(0, 0) } 33% { transform: translate(-40px, -26px) } 66% { transform: translate(22px, -40px) } }
@keyframes as-mouth { 0%, 49% { opacity: 1 } 50%, 100% { opacity: 0 } }
@keyframes as-wave { 0%, 100% { opacity: .15 } 50% { opacity: 1 } }
</style>`;

function thoughtBubble(): string {
  return `<g class="as" transform="translate(-150 70) scale(1.12)">
  <circle cx="640" cy="330" r="22" fill="#fff" stroke-width="16" ${STROKE}/>
  <circle cx="690" cy="262" r="34" fill="#fff" stroke-width="16" ${STROKE}/>
  <path d="M700 205 C680 140 750 95 800 120 C830 70 920 90 915 150 C965 165 960 245 905 255 C900 300 820 310 800 280 C760 310 690 285 700 240 C660 235 665 205 700 205 Z" fill="#fff" stroke-width="18" ${STROKE}/>
  <circle cx="760" cy="195" r="20" fill="#111" style="animation: as-dot 1.4s infinite"/>
  <circle cx="815" cy="195" r="20" fill="#111" style="animation: as-dot 1.4s .2s infinite"/>
  <circle cx="870" cy="195" r="20" fill="#111" style="animation: as-dot 1.4s .4s infinite"/>
</g>`;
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
    const prop = state === 'thinking' ? thoughtBubble() : state === 'writing' ? pencil() : magnifier();
    body = `${inner(base)}${prop}`;
  }
  return `${openingTag}${STYLE}${body}</svg>`;
}
