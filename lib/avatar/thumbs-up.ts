/**
 * THE THUMBS-UP 👍 of the «grateful» gesture (2026-12-05), shared by the drawn
 * avatar (state-versions.ts), the photo badge (AgentAvatar) and the alternative
 * full-screen celebration (lib/chat/gratitude-burst.ts).
 *
 * Nicolás (msg 47385): «muy sencillo… dale más diseño». Same black Notion line
 * as the avatar, with a well-proportioned hand (thumb knuckle, four stacked
 * fingers), a cuff with a seam and a button, a subtle light blue/teal tint
 * under the stroke and three short motion lines as the accent.
 *
 * Drawn on a 200 × 200 box. Static markup only (no user data), so it is safe
 * to inline.
 */
export const THUMB_VIEWBOX = '0 0 200 200';

/** Light brand tint under the black stroke (flat; the drawn avatar adds a gradient). */
export const THUMB_TINT = '#dcedf8';
export const THUMB_TINT_TO = '#d7f3ec';

const LINE = 'stroke="#111" stroke-linecap="round" stroke-linejoin="round"';

const HAND =
  'M60 104 C74 96 84 84 90 70 C95 58 96 44 95 32 C94 18 104 10 115 13 C128 17 133 31 131 46 ' +
  'C129 60 125 72 122 82 L160 82 C175 82 182 94 175 104 C187 108 188 126 174 129 ' +
  'C185 134 185 151 171 154 C180 159 177 176 162 177 L84 177 C72 177 64 172 60 166 Z';

/**
 * Inner markup of the thumbs-up. `fill` is the hand paint (a color or
 * `url(#id)`). `withAccent` adds the three motion lines (class
 * `thumb-accent` so each host can animate them).
 */
export function thumbsUpShapes({ fill = THUMB_TINT, withAccent = true }: { fill?: string; withAccent?: boolean } = {}): string {
  const accent = withAccent
    ? `<g class="thumb-accent" fill="none" stroke-width="9" ${LINE}><path d="M146 30 L162 16"/><path d="M152 50 L174 44"/><path d="M136 18 L142 7"/></g>`
    : '';
  return (
    `<rect x="18" y="96" width="44" height="86" rx="10" fill="#111" stroke-width="10" ${LINE}/>` +
    `<path d="M49 108 L49 170" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".85"/>` +
    `<circle cx="33" cy="139" r="5" fill="#fff"/>` +
    `<path d="${HAND}" fill="${fill}" stroke-width="10" ${LINE}/>` +
    `<path d="M104 26 C103 40 102 52 98 64" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".9"/>` +
    `<path d="M132 104 L173 104 M134 129 L172 129 M136 154 L169 154" fill="none" stroke-width="7" ${LINE}/>` +
    `<path d="M100 80 C108 84 114 84 122 82" fill="none" stroke-width="6" ${LINE}/>` +
    accent
  );
}

/** Full standalone <svg> (photo badge and full-screen alternative). */
export function thumbsUpSvg(): string {
  return `<svg viewBox="${THUMB_VIEWBOX}" aria-hidden="true">${thumbsUpShapes()}</svg>`;
}
