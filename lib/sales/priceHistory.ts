/**
 * Customer price history per item for the price authorization (Nicolás Rivera, 2026-12-01): on each offer line the
 * approver sees at what price the customer bought that item before (invoices and orders of the last 12 months).
 * PURE: the route reads the documents with customerOrders() and calls these helpers.
 */
import type { CustomerOrderLine } from './customerOrders';

export const PRICE_HISTORY_MONTHS = 12;
/** Documents shown per item (newest first). */
export const PRICE_HISTORY_PER_ITEM = 10;

export interface ItemPriceHistory {
  /** Newest first: invoices and orders of the customer with this item. */
  lines: CustomerOrderLine[];
  /** Last invoiced price; the last order price when there is no invoice. */
  lastPrice: number | null;
  lastDate: string | null;
  lastType: CustomerOrderLine['type'] | null;
  minPrice: number | null;
  maxPrice: number | null;
  /** Number of documents in the period (before the cap). */
  count: number;
}

/**
 * History of each offer item. Skips the documents of this same offer (e.g. the order already created from it) and
 * lines with price 0 (gifts, samples). PURE.
 */
export function priceHistoryByItem(
  lines: CustomerOrderLine[], codes: string[], opts: { exclude?: { type: CustomerOrderLine['type']; docEntry: number }[]; perItem?: number } = {}
): Record<string, ItemPriceHistory> {
  const skip = new Set((opts.exclude ?? []).map((e) => `${e.type}|${e.docEntry}`));
  const perItem = opts.perItem ?? PRICE_HISTORY_PER_ITEM;
  const out: Record<string, ItemPriceHistory> = {};
  for (const code of new Set(codes.filter(Boolean))) {
    const all = lines
      .filter((l) => l.itemCode === code && l.unitPrice > 0 && (l.type === 'Invoices' || l.type === 'Orders') && !skip.has(`${l.type}|${l.docEntry}`))
      .sort((a, b) => b.docDate.localeCompare(a.docDate) || b.docEntry - a.docEntry);
    const last = all.find((l) => l.type === 'Invoices') ?? all[0] ?? null;
    const prices = all.map((l) => l.unitPrice);
    out[code] = {
      lines: all.slice(0, perItem),
      lastPrice: last ? last.unitPrice : null,
      lastDate: last ? last.docDate : null,
      lastType: last ? last.type : null,
      minPrice: prices.length ? Math.min(...prices) : null,
      maxPrice: prices.length ? Math.max(...prices) : null,
      count: all.length,
    };
  }
  return out;
}

/** Percent change of the offer price against a previous price (one decimal); null without a previous price. PURE. */
export function priceChangePct(current: number, previous: number | null): number | null {
  if (previous == null || !(previous > 0) || !Number.isFinite(current)) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}
