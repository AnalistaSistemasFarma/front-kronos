/**
 * EXPORT PO CLARIFICATION (2026-12-15): board for the clarification of export purchase
 * orders. Built on top of the workflow «Aclaración de la orden de compra - Exportaciones»
 * (workflow 251 in the test database): each area keeps working on its own task and this
 * module gathers everything in one grid per order, replacing the export team's spreadsheet.
 *
 * PURE module (no database): used by the server routes and by the page.
 */

/** Subprocess URL that grants access to the module (subprocess_user_company). */
export const CLARIFICATION_ACCESS_URL = '/process/export-po-clarification';

/** Exact workflow name (process_category.process). */
export const CLARIFICATION_PROCESS_NAME = 'Aclaración de la orden de compra - Exportaciones';

/** Header field labels (process_form_field.field_label). */
export const HEADER_FIELDS = {
  po: 'No. orden de compra del cliente',
  customer: 'Cliente',
  poDate: 'Fecha de la orden de compra',
  shipDate: 'Fecha requerida para despacho (vacía = inmediato)',
  deliveryPlace: 'Lugar de entrega (puerto o aeropuerto)',
  incoterm: 'Incoterm',
  country: 'País',
} as const;

/** Product table of the order (the backbone of the grid). */
export const PRODUCTS_FIELD = 'Productos de la orden de compra';

/** Key of the item column in every table of the workflow (config_json, set by workflow 251). */
export const ITEM_COLUMN_KEY = 'articulo';

/** Default area for fields without an [Area] prefix. */
export const DEFAULT_AREA = 'Comercial exterior';

/** Areas in workflow order. The [Area] prefix of each field tells who owns it. */
export const AREA_ORDER = [
  'Comercial exterior',
  'Planeación',
  'Artes',
  'Compras',
  'Dirección Técnica',
  'Planta',
  'Garantía de Calidad',
] as const;

/** Closed request statuses (status_case): resolved, cancelled, draft. */
export const CLOSED_STATUSES = new Set([2, 3, 6]);
/** Task statuses (status_case). */
export const TASK_RESOLVED = 2;
export const TASK_CANCELLED = 3;

/** «[Planta] Acondicionamiento» → { area: 'Planta', title: 'Acondicionamiento' }. */
export function fieldArea(label: string): { area: string | null; title: string } {
  const m = /^\[([^\]]+)\]\s*(.*)$/.exec(label.trim());
  if (!m) return { area: null, title: label.trim() };
  return { area: m[1].trim(), title: m[2].trim() };
}

/** «Planta · Acondicionamiento (…)» → 'Planta'. */
export function taskArea(task: string): string {
  const i = task.indexOf('·');
  return (i >= 0 ? task.slice(0, i) : task).trim();
}

/** Key used to match rows of different tables by item (SAP code or text). */
export function itemKey(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    const code = o.ItemCode ?? o.code ?? o.value ?? o.label ?? o.ItemName ?? '';
    return String(code).trim().toUpperCase();
  }
  // «PT0001 - Product» → «PT0001»
  return String(value).trim().split(' - ')[0].trim().toUpperCase();
}
