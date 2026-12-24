/**
 * Hardware traffic light by age since purchase (2026-12-23, Cristian Baldion): 10 years or more
 * red, 5 to 9 yellow, under 5 green. Completed years count, so 9 years and 11 months is yellow.
 * Assets without a purchase date are shown apart: their age is unknown. Pure helpers.
 */

export const AGE_BANDS = [
  { value: 'red', label: '10 años o más', color: 'red' },
  { value: 'yellow', label: 'De 5 a 9 años', color: 'yellow' },
  { value: 'green', label: 'Menos de 5 años', color: 'green' },
  { value: 'unknown', label: 'Sin fecha de compra', color: 'gray' },
] as const;
export type AgeBand = (typeof AGE_BANDS)[number]['value'];

export const UNASSIGNED_LABEL = 'Sin asignar';

/**
 * Completed years from the purchase date to today (yyyy-mm-dd), or null without a usable date.
 * Dates are stored without time and read in UTC; 1900 is what SQL Server stores for an empty date.
 */
export function assetAgeYears(purchaseDate: string | Date | null | undefined, today: string): number | null {
  if (!purchaseDate) return null;
  const d = new Date(purchaseDate);
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() <= 1900) return null;
  const [y, m, day] = today.split('-').map(Number);
  const beforeAnniversary = m < d.getUTCMonth() + 1 || (m === d.getUTCMonth() + 1 && day < d.getUTCDate());
  return Math.max(0, y - d.getUTCFullYear() - (beforeAnniversary ? 1 : 0));
}

export function ageBand(purchaseDate: string | Date | null | undefined, today: string): AgeBand {
  const years = assetAgeYears(purchaseDate, today);
  if (years == null) return 'unknown';
  if (years >= 10) return 'red';
  return years >= 5 ? 'yellow' : 'green';
}

export interface AgeSummary {
  band: AgeBand;
  total: number;
  /** Who has them, most assets first; «Sin asignar» always goes last. */
  users: Array<{ name: string; total: number }>;
}

/** Count and holders of every band, in the order of AGE_BANDS. */
export function summarizeByAge(assets: Array<{ purchaseDate: string | Date | null; user: string | null }>, today: string): AgeSummary[] {
  return AGE_BANDS.map(({ value }) => {
    const rows = assets.filter((a) => ageBand(a.purchaseDate, today) === value);
    const counts = new Map<string, number>();
    for (const r of rows) {
      const name = (r.user ?? '').replace(/\s+/g, ' ').trim() || UNASSIGNED_LABEL;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const users = [...counts]
      .map(([name, total]) => ({ name, total }))
      .sort(
        (a, b) =>
          Number(a.name === UNASSIGNED_LABEL) - Number(b.name === UNASSIGNED_LABEL) || b.total - a.total || a.name.localeCompare(b.name, 'es')
      );
    return { band: value, total: rows.length, users };
  });
}

/** Today in Bogota, yyyy-mm-dd. */
export const bogotaToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
