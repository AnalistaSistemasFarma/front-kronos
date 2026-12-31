/**
 * Images of an already sanitized mail that never overflow the reader.
 *
 * Outlook writes `style="max-width:786px"` on each pasted image. An inline limit wins over the
 * `img{max-width:100%}` of the reader, so on a phone the image was cut at the right edge.
 * The limit of the author is kept, but never above the available width, and the shape is kept too.
 */
const IMG_TAG = /<img\b[^>]*>/gi;
const LENGTH = /^(\d{0,6}(?:\.\d{1,8})?)(px|pt|pc|in|cm|mm)?$/i;
/** Word and Outlook write sizes in points or inches. */
const UNIT_PIXELS: Record<string, number> = { px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };

type Declaration = [name: string, value: string];

function declarations(style: string): Declaration[] {
  return style
    .split(/;(?![^(]*\))/)
    .map((part): Declaration => {
      const at = part.indexOf(':');
      return at < 0 ? ['', ''] : [part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()];
    })
    .filter(([name, value]) => name && value);
}

function pixels(value: string | undefined): number | null {
  const match = LENGTH.exec((value ?? '').replace(/!important/i, '').trim());
  const n = Number(match?.[1]) * UNIT_PIXELS[match?.[2]?.toLowerCase() ?? 'px'];
  return n > 0 ? Math.round(n * 1000) / 1000 : null;
}

function fitImage(tag: string): string {
  const style = / style="([^"]*)"/i.exec(tag);
  const list = declarations(style?.[1] ?? '');
  const last = (name: string) => list.filter(([n]) => n === name).at(-1)?.[1];
  const limit = last('max-width')?.replace(/\s*!important/i, '').trim();
  const width = pixels(last('width') ?? / width="([^"]*)"/i.exec(tag)?.[1]);
  const height = pixels(last('height') ?? / height="([^"]*)"/i.exec(tag)?.[1]);

  const extra = [`max-width:${limit && /^[\d.]+(px|pt|em|rem|in|cm|mm)$/i.test(limit) ? `min(100%,${limit})` : '100%'} !important`];
  // A minimum width would win over the limit.
  if (last('min-width')) extra.push('min-width:0 !important');
  // With both sides fixed, the height follows the width when the image shrinks.
  if (width && height) extra.push('height:auto !important', `aspect-ratio:${width}/${height}`);

  const next = [...(style?.[1] ? [style[1].replace(/;\s*$/, '')] : []), ...extra].join(';');
  return style ? tag.replace(style[0], () => ` style="${next}"`) : tag.replace(/\s*\/?>$/, () => ` style="${next}">`);
}

export function fitImages(html: string): string {
  return html.replace(IMG_TAG, fitImage);
}
