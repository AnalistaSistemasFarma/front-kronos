/** Suppliers of a legalization that somebody must create in SAP before the draft. PURE. */

export const CHECK_SUPPLIERS_ACTION = 'legalization.check_suppliers';

/**
 * Option that the SAP step marks in the request when a supplier is missing. The task that creates suppliers is
 * conditioned to it, so the flow opens that task only in those requests. Same pattern as the sales evaluation.
 */
export const PENDING_SUPPLIERS_FIELD = 'Proveedores sin registrar en SAP al autorizar';
export const PENDING_SUPPLIERS_OPTION = 'Sí';

export interface PendingSupplier {
  nit: string;
  name: string;
}

/** They travel in one column of the execution history (2000 characters). */
const MAX_SAVED = 15;

/** Suppliers of the table, once each, with the name that the invoice shows. Rows without a tax ID are not suppliers yet. */
export function suppliersOf(rows: PendingSupplier[]): PendingSupplier[] {
  const found = new Map<string, PendingSupplier>();
  for (const { nit, name } of rows) if (nit && !found.get(nit)?.name) found.set(nit, { nit, name: name.trim().slice(0, 80) });
  return [...found.values()];
}

export const savedSuppliers = (missing: PendingSupplier[]) => ({ missing: missing.slice(0, MAX_SAVED) });

export function parseSavedSuppliers(json: string | null | undefined): PendingSupplier[] {
  try {
    const missing = (JSON.parse(json ?? '') as { missing?: unknown }).missing;
    return Array.isArray(missing) ? missing.map((m) => ({ nit: String(m?.nit ?? ''), name: String(m?.name ?? '') })).filter((m) => m.nit) : [];
  } catch {
    return [];
  }
}

const label = ({ nit, name }: PendingSupplier) => (name ? `${name} (NIT ${nit})` : `NIT ${nit}`);
export const suppliersText = (missing: PendingSupplier[]) => missing.map(label).join(', ');

/** Why the task cannot be resolved yet. */
export const stillMissingText = (missing: PendingSupplier[]) =>
  `Todavía ${missing.length === 1 ? 'falta un proveedor' : `faltan ${missing.length} proveedores`} en SAP: ${suppliersText(missing)}. Créalo${missing.length === 1 ? '' : 's'} en SAP y vuelve a resolver la tarea.`;
