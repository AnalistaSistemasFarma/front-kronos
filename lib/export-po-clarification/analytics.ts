/** Pure calculations shared by the clarification views, exports and forecast. */
import type { ClarificationRow, TaskState } from './data';

export interface AreaValue {
  area: string;
  label: string;
  value: string;
}

export interface ProductLine {
  itemCode: string;
  item: string;
  quantity: number | null;
  presentation: string;
  saleType: string;
  tender: string;
  labelMarking: string;
  cartonMarking: string;
  /** Marking text of the product: GTIN, ISSS code, legends (2026-12-29). */
  markingText: string;
  /** Minimum shelf life the customer requires. */
  minShelfLife: string;
  holder: string;
  requirements: string;
  samples: string;
  areaValues: AreaValue[];
}

export interface OverviewTask {
  id: number;
  area: string;
  task: string;
  state: TaskState;
  assignee: string | null;
  mine: boolean;
  startedAt: string | null;
  resolvedAt: string | null;
}

export interface OverviewRow extends ClarificationRow {
  statusCode: number;
  companyId: number | null;
  createdByMe: boolean;
  pendingForMe: boolean;
  participates: boolean;
  closedAt: string | null;
  products: ProductLine[];
  tasks: OverviewTask[];
  extraAlerts: string[];
}

export interface WorkflowStep {
  task: string;
  area: string;
  assignees: string;
  conditional: boolean;
}

export interface Overview {
  enabled: boolean;
  rows: OverviewRow[];
  truncated: boolean;
  createUrl: string | null;
  canEditForecast: boolean;
  workflow: WorkflowStep[];
}

export interface ClarificationAlert {
  code: 'overdue' | 'upcoming' | 'duplicate' | 'returned' | 'marking' | 'missing' | 'schedule';
  severity: 'error' | 'warning';
  message: string;
}

const DAY = 86400000;

export function normalize(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

/** Returns YYYY-MM-DD for ISO or dd/mm/yyyy dates. */
export function parseDay(value: string | null | undefined): string | null {
  if (!value) return null;
  const s = value.trim();
  let y: number, m: number, d: number;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  const local = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (local) [d, m, y] = [Number(local[1]), Number(local[2]), Number(local[3])];
  else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

export function bogotaDay(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() - 5 * 3600000).toISOString().slice(0, 10);
}

export function today(): string {
  return bogotaDay(new Date())!;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
}

export function displayDay(value: string | null | undefined): string {
  const d = parseDay(value);
  return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : value || '—';
}

export function displayNumber(value: number | null | undefined): string {
  return value == null ? '—' : new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 }).format(value);
}

export function requestLabel(row: Pick<ClarificationRow, 'id' | 'consecutive'>): string {
  return row.consecutive || `#${row.id}`;
}

export function clarificationRequestUrl(id: number): string {
  return `/process/request-general/view-request?id=${id}&from=general-requests`;
}

/** Stored numeric values use a decimal point; formatted display values are not used here. */
export function parseQuantity(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  const s = value.trim();
  const parts = s.split('.');
  const integer = parts[0].startsWith('-') ? parts[0].slice(1) : parts[0];
  const digits = (v: string) => v.length > 0 && [...v].every((c) => c >= '0' && c <= '9');
  if (parts.length > 2 || !digits(integer) || (parts.length === 2 && !digits(parts[1]))) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function duplicateKey(row: OverviewRow): string | null {
  if (!row.po.trim() || row.statusCode === 3 || row.statusCode === 6) return null;
  const customer = normalize(row.customer.split(' - ')[0]);
  return `${row.companyId ?? row.company}|${customer}|${normalize(row.po)}`;
}

export function findDuplicates(rows: OverviewRow[]): Map<number, string[]> {
  const groups = new Map<string, OverviewRow[]>();
  for (const r of rows) {
    const k = duplicateKey(r);
    if (!k) continue;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const out = new Map<number, string[]>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const r of group) out.set(r.id, group.filter((o) => o.id !== r.id).map(requestLabel));
  }
  return out;
}

export function clarificationAlerts(
  row: OverviewRow,
  duplicates: Map<number, string[]>,
  now: string = today()
): ClarificationAlert[] {
  if (row.statusCode === 3) return [];
  const alerts: ClarificationAlert[] = [];
  const dup = duplicates.get(row.id);
  if (dup) {
    alerts.push({
      code: 'duplicate',
      severity: 'warning',
      message: `La misma orden de compra del cliente también está en ${dup.join(', ')}.`,
    });
  }
  if (!row.open) return alerts;

  const ship = parseDay(row.shipDate);
  const ordered = parseDay(row.poDate);
  if (ship && ordered && ship < ordered) {
    alerts.push({
      code: 'schedule',
      severity: 'error',
      message: `La fecha de despacho (${displayDay(ship)}) es anterior a la de la orden de compra (${displayDay(ordered)}).`,
    });
  }
  if (ship) {
    const left = daysBetween(now, ship);
    if (left < 0) {
      alerts.push({
        code: 'overdue',
        severity: 'error',
        message: `Despacho vencido hace ${-left} día(s) (${displayDay(ship)}).`,
      });
    } else if (left <= 7) {
      alerts.push({
        code: 'upcoming',
        severity: 'warning',
        message: left === 0 ? 'El despacho es hoy.' : `Despacho en ${left} día(s) (${displayDay(ship)}).`,
      });
    }
  }
  if (row.statusCode === 7) {
    alerts.push({ code: 'returned', severity: 'error', message: 'La solicitud fue devuelta y requiere revisión.' });
  }
  if (row.products.length === 0) {
    alerts.push({ code: 'missing', severity: 'warning', message: 'La orden no tiene productos registrados.' });
  }
  for (const p of row.products) {
    const name = p.itemCode || 'Producto sin código';
    const missing: string[] = [];
    if (!p.itemCode) missing.push('artículo');
    if (p.quantity == null || p.quantity <= 0) missing.push('cantidad válida');
    if (!p.presentation) missing.push('presentación');
    if (!p.labelMarking) missing.push('marcación de etiqueta');
    if (!p.cartonMarking) missing.push('marcación de plegadiza');
    if (!p.saleType) missing.push('tipo de venta');
    if (!p.holder) missing.push('titular del registro sanitario');
    if (!p.requirements) missing.push('requisitos adicionales');
    if (normalize(p.saleType) === 'licitacion' && !p.tender) missing.push('número de licitación');
    if (missing.length) {
      alerts.push({ code: 'missing', severity: 'warning', message: `${name}: falta ${missing.join(', ')}.` });
    }
  }
  for (const message of row.extraAlerts) {
    alerts.push({ code: 'schedule', severity: 'warning', message });
  }
  return alerts;
}

export interface OverviewFilters {
  search: string;
  country: string | null;
  customer: string | null;
  area: string | null;
  assignee: string | null;
  from: string;
  to: string;
}

export const EMPTY_FILTERS: OverviewFilters = {
  search: '',
  country: null,
  customer: null,
  area: null,
  assignee: null,
  from: '',
  to: '',
};

export function currentTasks(row: OverviewRow): OverviewTask[] {
  if (!row.open) return [];
  return row.tasks.filter((t) => t.state === 'in_progress');
}

export function filterOverview(rows: OverviewRow[], f: OverviewFilters): OverviewRow[] {
  const q = normalize(f.search);
  return rows.filter((r) => {
    if (f.country && r.country !== f.country) return false;
    if (f.customer && r.customer !== f.customer) return false;
    if (f.area && !currentTasks(r).some((t) => t.area === f.area)) return false;
    if (f.assignee && !currentTasks(r).some((t) => (t.assignee || 'Sin responsable') === f.assignee)) return false;
    const created = bogotaDay(r.createdAt);
    if (f.from && (!created || created < f.from)) return false;
    if (f.to && (!created || created > f.to)) return false;
    if (!q) return true;
    return normalize(
      [
        r.po,
        r.customer,
        r.country,
        r.consecutive,
        r.id,
        r.requester,
        r.currentArea,
        ...r.products.flatMap((p) => [p.item, p.tender]),
        ...currentTasks(r).map((t) => t.assignee),
      ].join(' ')
    ).includes(q);
  });
}

export interface AreaMetric {
  area: string;
  active: number;
  overdue: number;
  completed: number;
  averageDays: number | null;
  longestWait: number | null;
}

export function areaMetrics(rows: OverviewRow[], now: string = today()): AreaMetric[] {
  const map = new Map<string, { active: Set<number>; overdue: Set<number>; durations: number[]; completed: number; waits: number[] }>();
  const get = (area: string) => {
    let m = map.get(area);
    if (!m) {
      m = { active: new Set(), overdue: new Set(), durations: [], completed: 0, waits: [] };
      map.set(area, m);
    }
    return m;
  };
  for (const r of rows) {
    if (r.statusCode === 3 || r.statusCode === 6) continue;
    const ship = parseDay(r.shipDate);
    for (const t of r.tasks) {
      if (t.state === 'cancelled') continue;
      const m = get(t.area);
      if (t.state === 'done') {
        m.completed++;
        if (t.startedAt && t.resolvedAt) {
          const ms = Date.parse(t.resolvedAt) - Date.parse(t.startedAt);
          if (Number.isFinite(ms) && ms >= 0) m.durations.push(ms / DAY);
        }
      } else if (r.open && t.state === 'in_progress') {
        m.active.add(r.id);
        if (ship && ship < now) m.overdue.add(r.id);
        const start = bogotaDay(t.startedAt);
        if (start) m.waits.push(Math.max(0, daysBetween(start, now)));
      }
    }
  }
  return [...map.entries()].map(([area, m]) => ({
    area,
    active: m.active.size,
    overdue: m.overdue.size,
    completed: m.completed,
    averageDays: m.durations.length ? m.durations.reduce((a, b) => a + b, 0) / m.durations.length : null,
    longestWait: m.waits.length ? Math.max(...m.waits) : null,
  }));
}
