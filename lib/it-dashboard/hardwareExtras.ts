/**
 * Dashboard TI - hardware extras (2026-12-01): straight-line monthly
 * depreciation, warranty, toner / cartridge purchases for printers and the
 * port map of switches and DVRs. Pure helpers (no DB).
 */

const norm = (v: string | null | undefined) =>
  (v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

export const isPrinterType = (type: string | null | undefined) => /impresora|printer|multifuncional/.test(norm(type));
export const isPortAssetType = (type: string | null | undefined) => /switch|\bdvr\b|\bnvr\b/.test(norm(type));

/* ------------------------------------------------------------------ */
/* Depreciation (straight line, monthly)                               */
/* ------------------------------------------------------------------ */

/** Default useful life in months by asset type; each asset can override it. */
export function defaultUsefulLifeMonths(type: string | null | undefined): number {
  const t = norm(type);
  if (/celular|tablet|telefono|movil/.test(t)) return 36;
  return 60;
}

/** Whole months between two YYYY-MM-DD dates (0 when the end is before the start). */
export function monthsBetween(startIso: string, endIso: string): number {
  const [y1, m1, d1] = startIso.slice(0, 10).split('-').map(Number);
  const [y2, m2, d2] = endIso.slice(0, 10).split('-').map(Number);
  let months = (y2 - y1) * 12 + (m2 - m1);
  if (d2 < d1) months -= 1;
  return Math.max(0, months);
}

export interface Depreciation {
  cost: number;
  lifeMonths: number;
  monthly: number;
  elapsedMonths: number;
  accumulated: number;
  bookValue: number;
  percent: number;
  /** YYYY-MM-DD when the asset is fully depreciated. */
  endDate: string;
}

export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(d, last));
  return date.toISOString().slice(0, 10);
}

/** Straight-line monthly depreciation from the purchase date; null without cost or date. */
export function computeDepreciation(
  cost: number | null | undefined,
  purchaseDate: string | null | undefined,
  lifeMonths: number,
  todayIso: string
): Depreciation | null {
  if (cost == null || !Number.isFinite(cost) || cost <= 0 || !purchaseDate || lifeMonths <= 0) return null;
  const monthly = cost / lifeMonths;
  const elapsedMonths = Math.min(lifeMonths, monthsBetween(purchaseDate, todayIso));
  const accumulated = Math.round(monthly * elapsedMonths * 100) / 100;
  const bookValue = Math.max(0, Math.round((cost - accumulated) * 100) / 100);
  return {
    cost,
    lifeMonths,
    monthly: Math.round(monthly * 100) / 100,
    elapsedMonths,
    accumulated,
    bookValue,
    percent: Math.round((elapsedMonths / lifeMonths) * 1000) / 10,
    endDate: addMonths(purchaseDate, lifeMonths),
  };
}

/* ------------------------------------------------------------------ */
/* Warranty                                                            */
/* ------------------------------------------------------------------ */

/** Rule given by Cristian Baldion (2026-12-01): ThinkPad 36 months, ThinkBook 12 months. */
export function defaultWarrantyMonths(model: string | null | undefined, name: string | null | undefined): number | null {
  const text = `${norm(model)} ${norm(name)}`;
  if (/thinkpad/.test(text)) return 36;
  if (/thinkbook/.test(text)) return 12;
  return null;
}

export type WarrantyState = 'valid' | 'due_soon' | 'expired' | 'unknown';

export function warrantyStatus(endDate: string | null, todayIso: string): WarrantyState {
  if (!endDate) return 'unknown';
  if (endDate < todayIso) return 'expired';
  return monthsBetween(todayIso, endDate) < 2 ? 'due_soon' : 'valid';
}

export const WARRANTY_BADGE: Record<WarrantyState, { label: string; color: string }> = {
  valid: { label: 'Vigente', color: 'teal' },
  due_soon: { label: 'Por vencer', color: 'orange' },
  expired: { label: 'Vencida', color: 'red' },
  unknown: { label: 'Sin dato', color: 'gray' },
};

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

const asText = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());
function asInt(v: unknown): number | null | 'bad' {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : 'bad';
}
function asMoney(v: unknown): number | null | 'bad' {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 1e13 ? Math.round(n * 100) / 100 : 'bad';
}
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

export interface AssetExtraInput {
  usefulLifeMonths: number | null;
  warrantyMonths: number | null;
}

export function validateExtra(body: unknown): { ok: true; value: AssetExtraInput } | { ok: false; error: string } {
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const life = asInt(src.usefulLifeMonths);
  const warranty = asInt(src.warrantyMonths);
  if (life === 'bad' || (typeof life === 'number' && (life < 1 || life > 360))) return { ok: false, error: 'Vida útil: entre 1 y 360 meses.' };
  if (warranty === 'bad' || (typeof warranty === 'number' && (warranty < 0 || warranty > 240))) {
    return { ok: false, error: 'Garantía: entre 0 y 240 meses.' };
  }
  return { ok: true, value: { usefulLifeMonths: life, warrantyMonths: warranty } };
}

export const SUPPLY_ITEMS = [
  { value: 'toner', label: 'Tóner' },
  { value: 'cartucho', label: 'Cartucho' },
  { value: 'otro', label: 'Otro insumo' },
] as const;
export const supplyLabel = (v: string) => SUPPLY_ITEMS.find((s) => s.value === v)?.label ?? v;

export interface SupplyInput {
  purchaseDate: string;
  item: string;
  reference: string;
  quantity: number;
  cost: number | null;
  provider: string;
  notes: string;
}

export function validateSupply(body: unknown): { ok: true; value: SupplyInput } | { ok: false; error: string } {
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const purchaseDate = asText(src.purchaseDate);
  if (!isDate(purchaseDate)) return { ok: false, error: 'Elija la fecha de compra.' };
  const item = asText(src.item);
  if (!SUPPLY_ITEMS.some((s) => s.value === item)) return { ok: false, error: 'Elija tóner, cartucho u otro insumo.' };
  const quantity = asInt(src.quantity ?? 1);
  if (quantity === 'bad' || quantity == null || quantity < 1 || quantity > 10000) return { ok: false, error: 'Cantidad no válida.' };
  const cost = asMoney(src.cost);
  if (cost === 'bad') return { ok: false, error: 'Costo no válido.' };
  const reference = asText(src.reference).slice(0, 100);
  const provider = asText(src.provider).slice(0, 100);
  const notes = asText(src.notes).slice(0, 300);
  return { ok: true, value: { purchaseDate, item, reference, quantity, cost, provider, notes } };
}

export const PORT_STATUSES = [
  { value: 'ocupado', label: 'Ocupado', color: 'blue' },
  { value: 'libre', label: 'Libre', color: 'gray' },
  { value: 'danado', label: 'Dañado', color: 'red' },
] as const;
export const portStatusLabel = (v: string) => PORT_STATUSES.find((s) => s.value === v)?.label ?? v;
export const portStatusColor = (v: string) => PORT_STATUSES.find((s) => s.value === v)?.color ?? 'gray';

export interface PortInput {
  portNumber: string;
  connectedTo: string;
  vlan: string;
  status: string;
  notes: string;
}

export function validatePort(body: unknown): { ok: true; value: PortInput } | { ok: false; error: string } {
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const portNumber = asText(src.portNumber).slice(0, 20);
  if (!portNumber) return { ok: false, error: 'Escriba el número o nombre del puerto.' };
  const status = asText(src.status) || 'libre';
  if (!PORT_STATUSES.some((s) => s.value === status)) return { ok: false, error: 'Estado no válido.' };
  return {
    ok: true,
    value: {
      portNumber,
      connectedTo: asText(src.connectedTo).slice(0, 150),
      vlan: asText(src.vlan).slice(0, 50),
      status,
      notes: asText(src.notes).slice(0, 300),
    },
  };
}

/** Occupation of a port map: occupied / total (damaged ports count in the total). */
export function portOccupation(ports: Array<{ status: string }>): { total: number; used: number; free: number; damaged: number; percent: number } {
  const total = ports.length;
  const used = ports.filter((p) => p.status === 'ocupado').length;
  const damaged = ports.filter((p) => p.status === 'danado').length;
  return { total, used, free: total - used - damaged, damaged, percent: total ? Math.round((used / total) * 1000) / 10 : 0 };
}
