/**
 * ISO week dimension of the dashboard models (pure).
 *
 * A week starts on Monday (ISO 8601). The input date is already a Bogotá
 * calendar date (YYYY-MM-DD), so no time zone math happens here.
 * The value shown to the viewer is "Sem 49 · 30 nov": ISO week number and the
 * Monday that opens the week. The label carries no year, so the chronological
 * order comes from weekSortKey (the year is recovered from the week number and
 * the Monday: the same pair repeats only every 5+ years).
 */

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'] as const;
const DAY = 86_400_000;
const LABEL = /^Sem (\d{1,2}) · (\d{1,2}) (ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)$/;

function iso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Monday (UTC ms) of ISO week 1 of a year: the week that holds January 4. */
function firstMonday(year: number): number {
  const jan4 = Date.UTC(year, 0, 4);
  return jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY;
}

/** ISO week of a YYYY-MM-DD date: number, Monday (YYYY-MM-DD) and label "Sem 49 · 30 nov". null if not a date. */
export function isoWeek(date: string | null | undefined): { week: number; monday: string; label: string } | null {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(ms)) return null;
  const monday = ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY;
  const thursday = new Date(monday + 3 * DAY);
  const week = Math.floor((monday - firstMonday(thursday.getUTCFullYear())) / (7 * DAY)) + 1;
  const m = new Date(monday);
  return { week, monday: iso(monday), label: `Sem ${week} · ${m.getUTCDate()} ${MONTHS[m.getUTCMonth()]}` };
}

/** Label of the week of a date ("Sem 49 · 30 nov"), or null. */
export function weekLabel(date: string | null | undefined): string | null {
  return isoWeek(date)?.label ?? null;
}

const sortCache = new Map<string, string>();

/**
 * Chronological sort key (the Monday, YYYY-MM-DD) of a week label. The year is the
 * latest one (up to next year, relative to `now`) whose ISO week `n` starts on that
 * day; data of the models spans at most 24 months, so the match is unique.
 * Values that are not week labels sort last.
 */
export function weekSortKey(label: string, now: Date = new Date()): string {
  const top = now.getUTCFullYear() + 1;
  const cacheKey = `${top}|${label}`;
  const hit = sortCache.get(cacheKey);
  if (hit) return hit;
  const m = LABEL.exec(label);
  let key = `~${label}`;
  if (m) {
    const week = Number(m[1]);
    const day = Number(m[2]);
    const month = MONTHS.indexOf(m[3] as (typeof MONTHS)[number]);
    for (let year = top; year >= top - 12; year--) {
      const monday = new Date(firstMonday(year) + (week - 1) * 7 * DAY);
      if (monday.getUTCDate() === day && monday.getUTCMonth() === month && isoWeek(iso(monday.getTime()))?.week === week) {
        key = iso(monday.getTime());
        break;
      }
    }
  }
  if (sortCache.size > 5000) sortCache.clear();
  sortCache.set(cacheKey, key);
  return key;
}

/** Comparator of week labels in chronological order. */
export function compareWeeks(a: string, b: string): number {
  const now = new Date();
  return weekSortKey(a, now).localeCompare(weekSortKey(b, now)) || a.localeCompare(b);
}
