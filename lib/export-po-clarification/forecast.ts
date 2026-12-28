/** Pure forecast calculations for export clarifications and tenders. */
import { itemKey } from './constants';
import { bogotaDay, normalize, parseDay, type OverviewRow } from './analytics';

export const TENDER_STATUSES = ['published', 'analysis', 'offered', 'won', 'lost', 'cancelled'] as const;
export type TenderStatus = (typeof TENDER_STATUSES)[number];

export const TENDER_STATUS_LABELS: Record<TenderStatus, string> = {
  published: 'Publicada',
  analysis: 'En análisis',
  offered: 'Ofertada',
  won: 'Ganada',
  lost: 'Perdida',
  cancelled: 'Cancelada',
};

export interface Molecule {
  id: number;
  name: string;
  unit: string;
  inventory: number;
  inProduction: number;
}

export interface MoleculeItem {
  itemCode: string;
  moleculeId: number;
  contentPerUnit: number;
}

export interface Tender {
  id: number;
  tenderNumber: string;
  customer: string;
  country: string;
  itemCode: string;
  quantity: number;
  month: string;
  status: TenderStatus;
  probability: number | null;
  linkedRequestId: number | null;
  notes: string;
  version: number;
}

export interface ForecastHistory {
  id: number;
  entityType: string;
  entityId: string;
  payload: string;
  changedBy: string;
  changedAt: string;
}

export interface ForecastData {
  installed: boolean;
  canEdit: boolean;
  molecules: Molecule[];
  items: MoleculeItem[];
  tenders: Tender[];
  history: ForecastHistory[];
}

export interface ForecastEntry {
  key: string;
  groupKey: string;
  name: string;
  unit: string;
  mapped: boolean;
  month: string;
  country: string;
  source: string;
  requestId: number | null;
  confirmed: number;
  estimated: number;
  pending: number;
}

export interface ForecastMonth {
  key: string;
  groupKey: string;
  name: string;
  unit: string;
  mapped: boolean;
  month: string;
  confirmed: number;
  estimated: number;
  pending: number;
  low: number;
  expected: number;
  high: number;
  entries: ForecastEntry[];
}

export interface ForecastTotal {
  groupKey: string;
  name: string;
  unit: string;
  mapped: boolean;
  confirmed: number;
  estimated: number;
  low: number;
  expected: number;
  high: number;
  inventory: number | null;
  inProduction: number | null;
  shortage: number | null;
}

export function historicalWinRate(tenders: Tender[]): number | null {
  const won = tenders.filter((t) => t.status === 'won').length;
  const lost = tenders.filter((t) => t.status === 'lost').length;
  return won + lost ? (won / (won + lost)) * 100 : null;
}

export function isActiveOrder(row: OverviewRow): boolean {
  return row.statusCode !== 3 && row.statusCode !== 6;
}

export function orderMonth(row: OverviewRow): string {
  return (parseDay(row.shipDate) ?? bogotaDay(row.createdAt) ?? '').slice(0, 7);
}

/** Orders that replace a tender: an explicit link or the same tender number and item. */
export function replacingOrders(t: Tender, rows: OverviewRow[]): OverviewRow[] {
  return rows.filter((r) => {
    if (!isActiveOrder(r)) return false;
    if (t.linkedRequestId === r.id) return true;
    return r.products.some(
      (p) =>
        p.tender.trim() !== '' &&
        normalize(p.tender) === normalize(t.tenderNumber) &&
        p.itemCode === itemKey(t.itemCode)
    );
  });
}

export function buildForecast(
  rows: OverviewRow[],
  data: Pick<ForecastData, 'molecules' | 'items' | 'tenders'>,
  filters: { month?: string | null; country?: string | null } = {}
): { months: ForecastMonth[]; totals: ForecastTotal[]; warnings: string[] } {
  const molecules = new Map(data.molecules.map((m) => [m.id, m]));
  const items = new Map(data.items.map((i) => [itemKey(i.itemCode), i]));
  const entries: ForecastEntry[] = [];
  const warnings: string[] = [];
  const historical = historicalWinRate(data.tenders);

  const convert = (code: string, label: string) => {
    const mapping = items.get(itemKey(code));
    const molecule = mapping ? molecules.get(mapping.moleculeId) : undefined;
    if (mapping && molecule) {
      return {
        groupKey: `molecule:${molecule.id}`,
        name: molecule.name,
        unit: molecule.unit,
        mapped: true,
        factor: mapping.contentPerUnit,
      };
    }
    return {
      groupKey: `item:${itemKey(code)}`,
      name: label || code || 'Sin artículo',
      unit: 'unidades',
      mapped: false,
      factor: 1,
    };
  };

  for (const r of rows) {
    if (!isActiveOrder(r)) continue;
    r.products.forEach((p, index) => {
      if (p.quantity == null || p.quantity <= 0) {
        warnings.push(`La solicitud ${r.consecutive || `#${r.id}`} tiene un producto sin cantidad válida; no se incluyó.`);
        return;
      }
      const c = convert(p.itemCode, p.item);
      entries.push({
        key: `order:${r.id}:${index}`,
        groupKey: c.groupKey,
        name: c.name,
        unit: c.unit,
        mapped: c.mapped,
        month: orderMonth(r),
        country: r.country,
        source: `OC ${r.po || 'sin número'} · ${r.consecutive || `#${r.id}`}`,
        requestId: r.id,
        confirmed: p.quantity * c.factor,
        estimated: 0,
        pending: 0,
      });
    });
  }

  for (const t of data.tenders) {
    if (t.status === 'lost' || t.status === 'cancelled') continue;
    if (replacingOrders(t, rows).length) continue;
    const c = convert(t.itemCode, t.itemCode);
    const quantity = t.quantity * c.factor;
    const won = t.status === 'won';
    const probability = t.probability ?? historical;
    if (!won && probability == null) {
      warnings.push(`La licitación ${t.tenderNumber} no tiene probabilidad; asígnele una para incluirla.`);
      continue;
    }
    entries.push({
      key: `tender:${t.id}`,
      groupKey: c.groupKey,
      name: c.name,
      unit: c.unit,
      mapped: c.mapped,
      month: t.month,
      country: t.country,
      source: `Licitación ${t.tenderNumber} · ${t.customer}`,
      requestId: null,
      confirmed: won ? quantity : 0,
      estimated: won ? 0 : (quantity * (probability ?? 0)) / 100,
      pending: won ? 0 : quantity,
    });
  }

  const filtered = entries.filter(
    (e) => (!filters.month || e.month === filters.month) && (!filters.country || e.country === filters.country)
  );
  const monthMap = new Map<string, ForecastMonth>();
  for (const e of filtered) {
    const key = `${e.groupKey}|${e.month}`;
    let m = monthMap.get(key);
    if (!m) {
      m = {
        key,
        groupKey: e.groupKey,
        name: e.name,
        unit: e.unit,
        mapped: e.mapped,
        month: e.month,
        confirmed: 0,
        estimated: 0,
        pending: 0,
        low: 0,
        expected: 0,
        high: 0,
        entries: [],
      };
      monthMap.set(key, m);
    }
    m.confirmed += e.confirmed;
    m.estimated += e.estimated;
    m.pending += e.pending;
    m.low = m.confirmed;
    m.expected = m.confirmed + m.estimated;
    m.high = m.confirmed + m.pending;
    m.entries.push(e);
  }
  const months = [...monthMap.values()].sort(
    (a, b) => a.month.localeCompare(b.month) || a.name.localeCompare(b.name, 'es')
  );

  const totalMap = new Map<string, ForecastTotal>();
  for (const m of months) {
    let t = totalMap.get(m.groupKey);
    if (!t) {
      const molecule = m.mapped ? molecules.get(Number(m.groupKey.split(':')[1])) : undefined;
      t = {
        groupKey: m.groupKey,
        name: m.name,
        unit: m.unit,
        mapped: m.mapped,
        confirmed: 0,
        estimated: 0,
        low: 0,
        expected: 0,
        high: 0,
        inventory: molecule ? molecule.inventory : null,
        inProduction: molecule ? molecule.inProduction : null,
        shortage: null,
      };
      totalMap.set(m.groupKey, t);
    }
    t.confirmed += m.confirmed;
    t.estimated += m.estimated;
    t.low += m.low;
    t.expected += m.expected;
    t.high += m.high;
  }
  for (const t of totalMap.values()) {
    if (t.inventory != null && t.inProduction != null) {
      t.shortage = Math.max(0, t.expected - t.inventory - t.inProduction);
    }
  }
  return {
    months,
    totals: [...totalMap.values()].sort((a, b) => a.name.localeCompare(b.name, 'es')),
    warnings: [...new Set(warnings)],
  };
}
