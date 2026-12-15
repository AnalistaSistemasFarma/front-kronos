/**
 * Number formatting for OpenUI charts (Colombian Spanish: 1.234.567,5).
 * Shared by the React renderer and the plain-text fallback, so every channel
 * shows the same figures.
 */
import type { ChartFormat } from './parse';

const LOCALE = 'es-CO';

const cache = new Map<string, Intl.NumberFormat>();

function formatter(decimals: number | undefined, currency: boolean, compact: boolean): Intl.NumberFormat {
  const key = `${decimals ?? 'auto'}|${currency}|${compact}`;
  let f = cache.get(key);
  if (!f) {
    const options: Intl.NumberFormatOptions = compact
      ? { notation: 'compact', maximumFractionDigits: 1 }
      : decimals === undefined
        ? { maximumFractionDigits: currency ? 0 : 2 }
        : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
    // Grouping is forced: es-CO leaves 4-digit numbers ungrouped by default (1234 instead of 1.234).
    f = new Intl.NumberFormat(LOCALE, { ...options, useGrouping: 'always' as unknown as boolean });
    cache.set(key, f);
  }
  return f;
}

function withUnit(text: string, unit: string | undefined): string {
  if (!unit) return text;
  return unit === '%' ? `${text} %` : `${text} ${unit}`;
}

/** Formats one value with the chart options: "$ 1.234.567", "12,5 %", "3 días". */
export function formatChartValue(value: number, format?: ChartFormat, opts: { compact?: boolean; unit?: string } = {}): string {
  if (!Number.isFinite(value)) return '-';
  const currency = format?.currency === true;
  const unit = opts.unit ?? format?.unit;
  const text = formatter(format?.decimals, currency, opts.compact === true).format(value);
  if (currency) return withUnit(value < 0 ? `-$ ${text.replace('-', '')}` : `$ ${text}`, unit && unit !== 'COP' ? unit : undefined);
  return withUnit(text, unit);
}

/** Formats a percentage (gauge, pie shares). */
export function formatPercent(value: number): string {
  return `${formatter(Math.abs(value) < 10 && value % 1 !== 0 ? 1 : 0, false, false).format(value)} %`;
}

/** Format of the secondary axis of a combo chart: its own unit, never currency. */
export function rightAxisFormat(format?: ChartFormat): ChartFormat {
  return { decimals: format?.decimals, unit: format?.rightUnit };
}
