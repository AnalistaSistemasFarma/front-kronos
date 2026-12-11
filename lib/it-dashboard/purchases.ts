/**
 * Dashboard TI - «COMPRAS» (2026-12-10): purchases of hardware and software
 * by purchase date (Fecha de compra), for a year, month, week, day or a date
 * range. Pure helpers.
 */

export const PURCHASE_PERIODS = [
  { value: 'year', label: 'Año' },
  { value: 'month', label: 'Mes' },
  { value: 'week', label: 'Semana' },
  { value: 'day', label: 'Día' },
  { value: 'range', label: 'Rango de fechas' },
] as const;

export type PurchasePeriod = (typeof PURCHASE_PERIODS)[number]['value'];

export interface PurchaseRow {
  source: 'hardware' | 'software';
  id: number;
  companyId: number | null;
  company: string;
  /** Asset type (hardware) or software kind label. */
  type: string;
  description: string;
  provider: string;
  /** yyyy-mm-dd */
  purchaseDate: string;
  quantity: number;
  /** Total cost of the purchase (software: licenses × unit cost). */
  cost: number | null;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (s: string) => new Date(`${s}T00:00:00Z`);

/**
 * Date range [from, to] (both inclusive, yyyy-mm-dd) of a period that
 * contains the reference date. Week = Monday to Sunday.
 */
export function periodRange(period: PurchasePeriod, ref: string, to?: string): { from: string; to: string } | null {
  if (!ISO_DAY.test(ref)) return null;
  const d = parse(ref);
  if (Number.isNaN(d.getTime())) return null;
  if (period === 'day') return { from: ref, to: ref };
  if (period === 'year') return { from: `${d.getUTCFullYear()}-01-01`, to: `${d.getUTCFullYear()}-12-31` };
  if (period === 'month') {
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
    return { from: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-01`, to: iso(last) };
  }
  if (period === 'week') {
    const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
    const start = new Date(d.getTime() - dow * 86400000);
    return { from: iso(start), to: iso(new Date(start.getTime() + 6 * 86400000)) };
  }
  if (!to || !ISO_DAY.test(to) || Number.isNaN(parse(to).getTime())) return null;
  return ref <= to ? { from: ref, to } : { from: to, to: ref };
}

export interface PurchaseSummary {
  count: number;
  total: number;
  hardware: { count: number; total: number };
  software: { count: number; total: number };
  byCompany: Array<{ company: string; count: number; total: number }>;
  byType: Array<{ type: string; count: number; total: number }>;
}

export function summarizePurchases(rows: PurchaseRow[]): PurchaseSummary {
  const group = (key: (r: PurchaseRow) => string) => {
    const map = new Map<string, { count: number; total: number }>();
    for (const r of rows) {
      const k = key(r);
      const g = map.get(k) ?? { count: 0, total: 0 };
      g.count += 1;
      g.total += r.cost ?? 0;
      map.set(k, g);
    }
    return [...map.entries()].map(([name, g]) => ({ name, ...g })).sort((a, b) => b.total - a.total || b.count - a.count);
  };
  const part = (src: PurchaseRow['source']) => {
    const list = rows.filter((r) => r.source === src);
    return { count: list.length, total: list.reduce((s, r) => s + (r.cost ?? 0), 0) };
  };
  return {
    count: rows.length,
    total: rows.reduce((s, r) => s + (r.cost ?? 0), 0),
    hardware: part('hardware'),
    software: part('software'),
    byCompany: group((r) => r.company).map(({ name, ...g }) => ({ company: name, ...g })),
    byType: group((r) => r.type || 'Sin tipo').map(({ name, ...g }) => ({ type: name, ...g })),
  };
}

/** CSV (semicolon, Excel in Spanish) of the purchases. */
export function purchasesCsv(rows: PurchaseRow[]): string {
  const esc = (v: string | number | null) => {
    const s = v == null ? '' : String(v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['Fecha de compra', 'Origen', 'Empresa', 'Tipo', 'Descripción', 'Proveedor', 'Cantidad', 'Costo'];
  const body = rows.map((r) =>
    [r.purchaseDate, r.source === 'hardware' ? 'Hardware' : 'Software', r.company, r.type, r.description, r.provider, r.quantity, r.cost ?? '']
      .map(esc)
      .join(';')
  );
  return `\uFEFF${[head.join(';'), ...body].join('\n')}`;
}
