/**
 * Count-up of KPI values (StatCard) in "Mis tableros": the stat value arrives already formatted in
 * Colombian Spanish ("$ 42.123.357.305", "4.164", "12,5 %", "-$ 1.200"). These helpers find the
 * number inside the text, keep its prefix, suffix and decimals, and rebuild the text for any
 * intermediate value so the figure can animate from the old value to the new one.
 */

export interface ParsedFigure {
  prefix: string;
  value: number;
  decimals: number;
  suffix: string;
}

// Integer part of an es-CO number ("." thousands); the ",decimals" part is read by hand below.
const INTEGER = /-?\d[\d.]*/;

function matchNumber(text: string): { index: number; raw: string } | null {
  const m = INTEGER.exec(text);
  if (!m) return null;
  let end = m.index + m[0].length;
  if (text[end] === ',' && /\d/.test(text[end + 1] ?? '')) {
    end += 1;
    while (end < text.length && /\d/.test(text[end])) end += 1;
  }
  return { index: m.index, raw: text.slice(m.index, end) };
}

/** Finds the number of an es-CO formatted text; null when there is none (e.g. "-" or "Sin datos"). */
export function parseEsCoFigure(text: string): ParsedFigure | null {
  if (typeof text !== 'string' || text.length > 80) return null;
  const m = matchNumber(text);
  if (!m) return null;
  const raw = m.raw;
  const [intPart, decPart] = raw.split(',');
  // Dots are always thousands separators in es-CO: every group after the first has 3 digits.
  const groups = intPart.replace('-', '').split('.');
  if (groups.slice(1).some((g) => g.length !== 3)) return null;
  const value = Number(`${intPart.replace(/\./g, '')}${decPart ? `.${decPart}` : ''}`);
  if (!Number.isFinite(value)) return null;
  let prefix = text.slice(0, m.index);
  let signed = value;
  // "-$ 1.200" (formatChartValue): the minus sign goes before the currency symbol.
  if (prefix === '-$ ') {
    prefix = '$ ';
    signed = -value;
  }
  return { prefix, value: signed, decimals: decPart ? decPart.length : 0, suffix: text.slice(m.index + raw.length) };
}

const formatters = new Map<number, Intl.NumberFormat>();

/** es-CO number with forced grouping (1.234, not 1234) and fixed decimals. */
export function formatEsCo(value: number, decimals: number): string {
  let f = formatters.get(decimals);
  if (!f) {
    f = new Intl.NumberFormat('es-CO', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: 'always' as unknown as boolean,
    });
    formatters.set(decimals, f);
  }
  return f.format(value);
}

/** Rebuilds the figure text for `value`, keeping prefix, suffix and decimals of `figure`. */
export function formatFigure(figure: ParsedFigure, value: number): string {
  const abs = formatEsCo(Math.abs(value), figure.decimals);
  const negative = value < 0 && Math.abs(value) >= 10 ** -figure.decimals / 2;
  if (figure.prefix === '$ ' && negative) return `-$ ${abs}${figure.suffix}`;
  return `${figure.prefix}${negative ? '-' : ''}${abs}${figure.suffix}`;
}

/** Ease-out cubic between `from` and `to` at progress t (0..1). */
export function tween(from: number, to: number, t: number): number {
  const p = Math.min(1, Math.max(0, t));
  return from + (to - from) * (1 - (1 - p) ** 3);
}

/**
 * Text to show at progress t of a change from `fromText` to `toText`. When either side has no
 * number or the shapes differ (prefix/suffix), it jumps straight to the new text.
 */
export function countUpText(fromText: string, toText: string, t: number): string {
  if (t >= 1 || fromText === toText) return toText;
  const a = parseEsCoFigure(fromText);
  const b = parseEsCoFigure(toText);
  if (!a || !b || a.prefix !== b.prefix || a.suffix !== b.suffix) return toText;
  return formatFigure(b, tween(a.value, b.value, t));
}
