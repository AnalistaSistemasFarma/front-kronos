/**
 * Health records: status filter, expiry and the numbers behind the «Ver en gráfica» view.
 * PURE module (no SAP, no React): the page maps each SAP row to a SummaryRecord first.
 */

/** What the page and the charts need from a record (SAP names stay in the page). */
export interface SummaryRecord {
  company: string;
  /** Marketing status as SAP stores it ('Activo' / 'Inactivo'; anything else is unknown). */
  status?: string | null;
  /** Expiry date, ISO (YYYY-MM-DD or a longer ISO string). */
  expiryDate?: string | null;
  country?: string | null;
}

export type RecordState = 'active' | 'inactive' | 'unknown';
export type ExpiryState = 'expired' | 'expiring' | 'valid' | 'none';
export type StateFilter = 'all' | 'active' | 'inactive' | 'expiring' | 'expired';

/** A record «expires soon» when it expires within these days. */
export const EXPIRING_DAYS = 90;
const DAY_MS = 86_400_000;

function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function recordState(status: string | null | undefined): RecordState {
  const value = fold(status ?? '');
  if (value === 'activo' || value === 'active') return 'active';
  if (value === 'inactivo' || value === 'inactive') return 'inactive';
  return 'unknown';
}

/** Calendar date (UTC midnight) of an ISO value, or null when it is not a date. */
function dayOf(value: string | null | undefined): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((value ?? '').trim());
  if (!match) return null;
  const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(time) ? null : time;
}

function todayOf(now: Date): number {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Whole days from today to the expiry date (negative = already expired); null without a date. */
export function daysToExpiry(expiryDate: string | null | undefined, now: Date = new Date()): number | null {
  const day = dayOf(expiryDate);
  if (day == null) return null;
  return Math.round((day - todayOf(now)) / DAY_MS);
}

export function expiryState(days: number | null): ExpiryState {
  if (days == null) return 'none';
  if (days < 0) return 'expired';
  if (days <= EXPIRING_DAYS) return 'expiring';
  return 'valid';
}

export function matchesStateFilter(record: SummaryRecord, filter: StateFilter, now: Date = new Date()): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'active':
    case 'inactive':
      return recordState(record.status) === filter;
    case 'expiring':
    case 'expired':
      return expiryState(daysToExpiry(record.expiryDate, now)) === filter;
  }
}

export type StateCounts = Record<StateFilter, number>;

export function countByFilter(records: SummaryRecord[], now: Date = new Date()): StateCounts {
  const counts: StateCounts = { all: records.length, active: 0, inactive: 0, expiring: 0, expired: 0 };
  for (const record of records) {
    const state = recordState(record.status);
    if (state === 'active') counts.active += 1;
    if (state === 'inactive') counts.inactive += 1;
    const expiry = expiryState(daysToExpiry(record.expiryDate, now));
    if (expiry === 'expiring') counts.expiring += 1;
    if (expiry === 'expired') counts.expired += 1;
  }
  return counts;
}

export interface CompanyBreakdown {
  company: string;
  active: number;
  inactive: number;
  unknown: number;
}

export interface MonthBucket {
  /** YYYY-MM */
  key: string;
  /** «ene 2027» */
  label: string;
  count: number;
}

export interface ChartSummary {
  total: number;
  byState: Record<RecordState, number>;
  byCompany: CompanyBreakdown[];
  /** Expiring records per month, from this month on (MONTHS_AHEAD months). */
  expiryByMonth: MonthBucket[];
  /** Already expired, counted apart from the months. */
  expired: number;
  /** Records without an expiry date. */
  withoutExpiry: number;
  /** Most frequent countries (TOP_COUNTRIES), the rest grouped as «Otros». */
  byCountry: Array<{ country: string; count: number }>;
}

export const MONTHS_AHEAD = 12;
export const TOP_COUNTRIES = 8;
const MONTH_LABELS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export function chartSummary(records: SummaryRecord[], now: Date = new Date()): ChartSummary {
  const byState: Record<RecordState, number> = { active: 0, inactive: 0, unknown: 0 };
  const companies = new Map<string, CompanyBreakdown>();
  const countries = new Map<string, number>();

  const startYear = now.getFullYear();
  const startMonth = now.getMonth();
  const expiryByMonth: MonthBucket[] = Array.from({ length: MONTHS_AHEAD }, (_, i) => {
    const year = startYear + Math.floor((startMonth + i) / 12);
    const month = (startMonth + i) % 12;
    return {
      key: `${year}-${String(month + 1).padStart(2, '0')}`,
      label: `${MONTH_LABELS[month]} ${year}`,
      count: 0,
    };
  });
  const monthIndex = new Map(expiryByMonth.map((bucket, i) => [bucket.key, i]));
  let expired = 0;
  let withoutExpiry = 0;

  for (const record of records) {
    const state = recordState(record.status);
    byState[state] += 1;

    const company = record.company || 'Sin empresa';
    const row = companies.get(company) ?? { company, active: 0, inactive: 0, unknown: 0 };
    row[state] += 1;
    companies.set(company, row);

    const country = (record.country ?? '').trim().toUpperCase() || 'SIN PAÍS';
    countries.set(country, (countries.get(country) ?? 0) + 1);

    const days = daysToExpiry(record.expiryDate, now);
    if (days == null) {
      withoutExpiry += 1;
    } else if (days < 0) {
      expired += 1;
    } else {
      const index = monthIndex.get((record.expiryDate ?? '').slice(0, 7));
      if (index != null) expiryByMonth[index].count += 1;
    }
  }

  const sortedCountries = [...countries.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const byCountry = sortedCountries.slice(0, TOP_COUNTRIES).map(([country, count]) => ({ country, count }));
  const rest = sortedCountries.slice(TOP_COUNTRIES).reduce((sum, [, count]) => sum + count, 0);
  if (rest > 0) byCountry.push({ country: 'Otros', count: rest });

  return {
    total: records.length,
    byState,
    byCompany: [...companies.values()].sort(
      (a, b) => b.active + b.inactive + b.unknown - (a.active + a.inactive + a.unknown) || a.company.localeCompare(b.company)
    ),
    expiryByMonth,
    expired,
    withoutExpiry,
    byCountry,
  };
}
