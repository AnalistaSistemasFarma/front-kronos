/** Dashboard TI - renewals pop-up: due today and in the next days (2026-12-22). Pure helpers. */

export const UPCOMING_RENEWAL_DAYS = 7;

const DAY_MS = 86_400_000;
const utcDay = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);

/** Whole days from today to the expiration date (both yyyy-mm-dd); null without a valid date. */
export function daysUntil(expirationDate: string | null | undefined, today: string): number | null {
  if (!expirationDate) return null;
  const diff = utcDay(expirationDate) - utcDay(today);
  return Number.isNaN(diff) ? null : Math.round(diff / DAY_MS);
}

/** Splits records into due today and due from tomorrow up to 7 days ahead, soonest first. */
export function splitRenewals<T extends { expirationDate: string }>(items: T[], today: string): { today: T[]; upcoming: Array<T & { daysLeft: number }> } {
  const dueToday: T[] = [];
  const upcoming: Array<T & { daysLeft: number }> = [];
  for (const item of items) {
    const daysLeft = daysUntil(item.expirationDate, today);
    if (daysLeft === 0) dueToday.push(item);
    else if (daysLeft != null && daysLeft > 0 && daysLeft <= UPCOMING_RENEWAL_DAYS) upcoming.push({ ...item, daysLeft });
  }
  return { today: dueToday, upcoming: upcoming.sort((a, b) => a.daysLeft - b.daysLeft) };
}
