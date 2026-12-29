/**
 * CUSTOMER–PRODUCT MASTER of the export clarification (2026-12-28): the «DATOS» sheet of the export
 * team's workbook (customer, item, presentation, Incoterm, country, registration holder…).
 * The sheet's «TERMINAL DESTINO», «Selectividad» and «Estado DEX» columns are NOT read: they are loose
 * dropdown lists that do not belong to the customer of each row (2026-12-29).
 * With it, choosing the customer and the items in a new clarification proposes the rest, so nobody types
 * the same data twice. PURE module (no database): parsing, normalization and matching.
 */

export type MasterRow = {
  customerName: string;
  itemCode: string;
  productName: string;
  presentation: string;
  incoterm: string;
  country: string;
  holder: string;
  unitsPerBox: number | null;
  marking: string;
};

/** Values the master can propose (keys used in the flow's «autofill» configuration). */
export type MasterFill = Partial<{
  customer: string;
  product: string;
  presentation: string;
  incoterm: string;
  country: string;
  holder: string;
  unitsPerBox: string;
  marking: string;
}>;

export const MASTER_SHEET = 'DATOS';
export const MAX_MASTER_ROWS = 5000;

/** Upper case, no accents, no punctuation, single spaces: «Drogueria  PISA, S.A.» → «DROGUERIA PISA S A». */
export function normalizeText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/** Legal suffixes that do not identify a customer («S.A.», «LTDA», «CIA»…). */
const LEGAL_WORDS = new Set(['S', 'A', 'SA', 'SAS', 'LTDA', 'CIA', 'DE', 'CV', 'RL', 'INC', 'LLC', 'Y', 'LA', 'EL']);

/** Comparable customer key: normalized words without legal suffixes. */
export function customerKey(value: unknown): string {
  return normalizeText(value)
    .split(' ')
    .filter((w) => w && !LEGAL_WORDS.has(w))
    .join(' ');
}

/** SAP code of an item value («PTAM0157 - AMPICILINA…» → «PTAM0157»). */
export function itemCodeOf(value: unknown): string {
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return itemCodeOf(o.ItemCode ?? o.code ?? o.value ?? '');
  }
  return String(value ?? '')
    .split(' - ')[0]
    .trim()
    .toUpperCase();
}

/** Customer name of an SAP partner value («C0012 - REFANIC S.A.» → «REFANIC S.A.»); plain names pass. */
export function customerNameOf(value: unknown): string {
  const s = String(value ?? '').trim();
  const i = s.indexOf(' - ');
  return i >= 0 ? s.slice(i + 3).trim() : s;
}

/** True when the master customer and the chosen SAP customer are the same company. */
export function sameCustomer(masterName: string, chosen: string): boolean {
  const a = customerKey(masterName);
  const b = customerKey(customerNameOf(chosen));
  if (!a || !b) return false;
  if (a === b) return true;
  const aw = a.split(' ');
  const bw = new Set(b.split(' '));
  // «REFANIC» matches «REFANIC NICARAGUA»; every word of the shorter name must be in the longer one.
  const [short, long] = aw.length <= bw.size ? [aw, bw] : [b.split(' '), new Set(aw)];
  return short.length > 0 && short.every((w) => long.has(w));
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('result' in o) return cellText(o.result);
    if ('text' in o) return cellText(o.text);
    if (Array.isArray(o.richText)) return (o.richText as { text?: string }[]).map((t) => t.text ?? '').join('');
    return '';
  }
  return String(v).replace(/\s+/g, ' ').trim();
}

const HEADERS: Record<keyof Omit<MasterRow, 'unitsPerBox'> | 'unitsPerBox', string[]> = {
  customerName: ['CLIENTE'],
  productName: ['PRODUCTO'],
  itemCode: ['ARTICULO'],
  presentation: ['PRESENTACION COMERCIAL', 'PRESENTACION'],
  incoterm: ['TERMINO NEGOCIACION', 'INCOTERM'],
  country: ['PAIS'],
  holder: ['TITULAR REGISTRO', 'TITULAR'],
  unitsPerBox: ['CANTIDAD POR CORRUGADO'],
  marking: ['MARCACION ETIQUETA', 'MARCACION'],
};

/**
 * Rows of the DATOS sheet (first row = headers, matched by name so moved columns still work).
 * Returns the clean rows and the problems found (missing headers, rows without item, repeated pairs).
 */
export function parseMasterSheet(rows: unknown[][]): { rows: MasterRow[]; problems: string[] } {
  const problems: string[] = [];
  if (rows.length === 0) return { rows: [], problems: ['La hoja DATOS está vacía.'] };
  const header = rows[0].map((h) => normalizeText(cellText(h)));
  const col = {} as Record<keyof MasterRow, number>;
  for (const [key, names] of Object.entries(HEADERS) as [keyof MasterRow, string[]][]) {
    // The first matching column (the sheet repeats «CLIENTE» at the end as a separate list).
    col[key] = header.findIndex((h) => names.some((n) => h === n));
  }
  for (const required of ['customerName', 'itemCode'] as const) {
    if (col[required] < 0) problems.push(`Falta la columna ${HEADERS[required][0]} en la hoja DATOS.`);
  }
  if (problems.length) return { rows: [], problems };

  const out: MasterRow[] = [];
  const seen = new Set<string>();
  rows.slice(1).forEach((raw, i) => {
    const get = (k: keyof MasterRow) => (col[k] >= 0 ? cellText(raw[col[k]]) : '');
    const itemCode = itemCodeOf(get('itemCode'));
    const customerName = get('customerName');
    if (!itemCode && !customerName) return; // empty row
    if (!itemCode || !customerName) {
      problems.push(`Fila ${i + 2}: falta ${itemCode ? 'el cliente' : 'el artículo'}; se omitió.`);
      return;
    }
    const key = `${customerKey(customerName)}|${itemCode}`;
    if (seen.has(key)) {
      problems.push(`Fila ${i + 2}: ${customerName} · ${itemCode} está repetido; se dejó el primero.`);
      return;
    }
    seen.add(key);
    const units = Number(get('unitsPerBox').replace(/[^\d.]/g, ''));
    const na = (v: string) => (/^N\.?\s?A\.?$/i.test(v) ? '' : v);
    out.push({
      customerName,
      itemCode,
      productName: get('productName'),
      presentation: get('presentation'),
      incoterm: na(get('incoterm')).toUpperCase(),
      country: get('country'),
      holder: get('holder'),
      unitsPerBox: Number.isFinite(units) && units > 0 ? units : null,
      marking: na(get('marking')),
    });
  });
  if (out.length > MAX_MASTER_ROWS) {
    return { rows: [], problems: [`La hoja tiene ${out.length} filas; el máximo es ${MAX_MASTER_ROWS}.`] };
  }
  return { rows: out, problems };
}

/** The value all rows share for a key, or '' when they disagree (then nothing is proposed). */
function common(rows: MasterRow[], key: 'incoterm' | 'country' | 'holder'): string {
  const values = [...new Set(rows.map((r) => r[key]).filter(Boolean))];
  return values.length === 1 ? values[0] : '';
}

/** What choosing a customer proposes: only what all its products agree on. */
export function fillForCustomer(rows: MasterRow[], chosen: string): MasterFill | null {
  const mine = rows.filter((r) => sameCustomer(r.customerName, chosen));
  if (mine.length === 0) return null;
  return {
    customer: mine[0].customerName,
    country: common(mine, 'country'),
    incoterm: common(mine, 'incoterm'),
  };
}

/** What choosing an item proposes (the row of the chosen customer first when the item has several). */
export function fillForItem(rows: MasterRow[], item: string, chosenCustomer?: string): MasterFill | null {
  const code = itemCodeOf(item);
  if (!code) return null;
  const candidates = rows.filter((r) => r.itemCode === code);
  if (candidates.length === 0) return null;
  const byCustomer = chosenCustomer ? candidates.filter((r) => sameCustomer(r.customerName, chosenCustomer)) : [];
  // With a customer chosen, only ITS row counts: the row of another customer would propose a foreign
  // country, Incoterm or holder (review of 2026-12-29). Without a customer, a single row is used.
  const pick = chosenCustomer?.trim() ? (byCustomer[0] ?? null) : candidates.length === 1 ? candidates[0] : null;
  if (!pick) {
    // Item of other customers, or of several and none chosen: only what they all share.
    return { presentation: [...new Set(candidates.map((r) => r.presentation))].length === 1 ? candidates[0].presentation : '' };
  }
  return {
    customer: pick.customerName,
    product: pick.productName,
    presentation: pick.presentation,
    incoterm: pick.incoterm,
    country: pick.country,
    holder: pick.holder,
    unitsPerBox: pick.unitsPerBox != null ? String(pick.unitsPerBox) : '',
    marking: pick.marking,
  };
}
