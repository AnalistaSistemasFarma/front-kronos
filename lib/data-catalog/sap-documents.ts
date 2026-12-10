/**
 * Catalog origin "sap_documents": standard SAP Business One marketing documents read from
 * the Service Layer of each company (sap_endpoints), GET only — the same read path as
 * olp_sales_summary. No SQL against SAP and no SAP objects are created.
 *
 * A FAMILY is a fixed set of SAP entities with a sign (e.g. purchases = purchase invoices
 * minus purchase credit notes). Its COLUMNS play the role sys.columns plays for a SQL view:
 * the administrator maps catalog fields to them, and only these names are accepted. Adding a
 * family or a column is a code change (reviewed); using them is configuration.
 *
 * Two fact grains (like olp_sales_summary):
 *   - header: one row per document (NetAmount = DocTotal − VatSum + WTAmount, signed);
 *   - line:   one row per document line (NetAmount = LineTotal × (1 − header discount %), signed),
 *             needed by line columns (item, item group, quantity, cost center, unit price).
 * Cancelled documents are skipped. Amounts are in local currency.
 */
export const SAP_CONNECTION_KEY = 'sap_sl';

export interface SapEntity {
  name: string;
  sign: 1 | -1;
  /** Value of the DocType column. */
  label: string;
}

export interface SapFamily {
  key: string;
  label: string;
  entities: readonly SapEntity[];
  /** Months a header query may span. */
  maxMonths: number;
  /** Months a line-level query may span (lines are heavy). */
  maxLineMonths: number;
}

export const SAP_FAMILIES: ReadonlyMap<string, SapFamily> = new Map(
  (
    [
      {
        key: 'purchases',
        label: 'Compras: facturas de proveedor menos notas crédito de proveedor',
        entities: [
          { name: 'PurchaseInvoices', sign: 1, label: 'Factura de proveedor' },
          { name: 'PurchaseCreditNotes', sign: -1, label: 'Nota crédito de proveedor' },
        ],
        maxMonths: 12,
        maxLineMonths: 6,
      },
      {
        key: 'sales',
        label: 'Ventas: facturas de cliente menos notas crédito de cliente',
        entities: [
          { name: 'Invoices', sign: 1, label: 'Factura' },
          { name: 'CreditNotes', sign: -1, label: 'Nota crédito' },
        ],
        maxMonths: 12,
        maxLineMonths: 3,
      },
    ] satisfies SapFamily[]
  ).map((f) => [f.key, f])
);

export interface SapColumn {
  name: string;
  typeName: 'nvarchar' | 'int' | 'decimal' | 'date';
  /** Only on line facts. */
  line: boolean;
  /** Multiplied by the entity sign (credit notes subtract). */
  signed?: boolean;
  /** Suggested sensitivity when the field is created. */
  sensitive?: boolean;
  description: string;
}

/** The "columns" of every family (what sys.columns is for a view). */
export const SAP_DOCUMENT_COLUMNS: readonly SapColumn[] = [
  { name: 'CompanyId', typeName: 'int', line: false, description: 'Empresa (id SynerLink)' },
  { name: 'CompanyName', typeName: 'nvarchar', line: false, description: 'Empresa' },
  { name: 'DocKey', typeName: 'nvarchar', line: false, description: 'Documento único (empresa-tipo-DocEntry), para contar documentos' },
  { name: 'DocType', typeName: 'nvarchar', line: false, description: 'Tipo de documento' },
  { name: 'DocNum', typeName: 'int', line: false, description: 'Número del documento' },
  { name: 'DocLabel', typeName: 'nvarchar', line: false, description: 'Documento: tipo, número y socio' },
  { name: 'DocDate', typeName: 'date', line: false, description: 'Fecha contable' },
  { name: 'CardCode', typeName: 'nvarchar', line: false, description: 'Código del socio de negocios' },
  { name: 'CardName', typeName: 'nvarchar', line: false, description: 'Socio de negocios (proveedor o cliente)' },
  { name: 'SalesPersonName', typeName: 'nvarchar', line: false, description: 'Comprador o vendedor del documento (SalesPersons)' },
  { name: 'DocCurrency', typeName: 'nvarchar', line: false, description: 'Moneda del documento' },
  { name: 'NetAmount', typeName: 'decimal', line: false, signed: true, description: 'Neto sin IVA en moneda local (cabecera o línea según el detalle)' },
  { name: 'ItemCode', typeName: 'nvarchar', line: true, description: 'Código del artículo' },
  { name: 'ItemLabel', typeName: 'nvarchar', line: true, description: 'Artículo: código y descripción' },
  { name: 'ItemGroup', typeName: 'nvarchar', line: true, description: 'Grupo de artículos' },
  { name: 'Quantity', typeName: 'decimal', line: true, signed: true, description: 'Cantidad' },
  { name: 'WarehouseCode', typeName: 'nvarchar', line: true, description: 'Bodega' },
  { name: 'CostingCode', typeName: 'nvarchar', line: true, description: 'Centro de costo (norma de reparto 1)' },
  { name: 'UnitPrice', typeName: 'decimal', line: true, sensitive: true, description: 'Precio unitario (sensible)' },
];

export const SAP_COLUMN_NAMES: readonly string[] = SAP_DOCUMENT_COLUMNS.map((c) => c.name);
const LINE_COLUMNS = new Set(SAP_DOCUMENT_COLUMNS.filter((c) => c.line).map((c) => c.name.toLowerCase()));

export function isSapLineColumn(name: string | null | undefined): boolean {
  return Boolean(name) && LINE_COLUMNS.has(String(name).toLowerCase());
}

const HEADER_SELECT = 'DocEntry,DocNum,DocDate,CardCode,CardName,SalesPersonCode,DocCurrency,DocTotal,VatSum,WTAmount,DiscountPercent,Cancelled';
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Service Layer GET paths of a family for a validated window (dates YYYY-MM-DD, never user text). */
export function sapFamilyPaths(family: SapFamily, window: { from: string; to: string }, lines: boolean): Array<{ entity: SapEntity; path: string }> {
  if (!DATE.test(window.from) || !DATE.test(window.to)) throw new Error('invalid window');
  const select = lines ? `${HEADER_SELECT},DocumentLines` : HEADER_SELECT;
  const filter = `$filter=DocDate ge '${window.from}' and DocDate le '${window.to}'`;
  return family.entities.map((entity) => ({ entity, path: `${entity.name}?$select=${select}&${filter}` }));
}

export interface SapDocument {
  DocEntry?: number;
  DocNum?: number;
  DocDate?: string;
  CardCode?: string | null;
  CardName?: string | null;
  SalesPersonCode?: number | null;
  DocCurrency?: string | null;
  DocTotal?: number;
  VatSum?: number;
  WTAmount?: number;
  DiscountPercent?: number;
  Cancelled?: string;
  DocumentLines?: Array<{
    ItemCode?: string | null;
    ItemDescription?: string | null;
    Quantity?: number;
    LineTotal?: number;
    WarehouseCode?: string | null;
    CostingCode?: string | null;
    UnitPrice?: number;
    Price?: number;
  }>;
}

export interface SapLookups {
  salesPeople: ReadonlyMap<number, string>;
  /** ItemCode -> group name (only loaded when a field needs ItemGroup). */
  itemGroups?: ReadonlyMap<string, string>;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v ?? 0) || 0);
const txt = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v).trim());

/** Documents of one company -> rows keyed by SAP_DOCUMENT_COLUMNS (pure). */
export function sapDocumentRows(
  docs: readonly SapDocument[],
  entity: SapEntity,
  company: { id: number; name: string },
  lookups: SapLookups,
  lines: boolean
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const d of docs) {
    if (d.Cancelled === 'tYES') continue;
    const salesPerson = d.SalesPersonCode != null && d.SalesPersonCode >= 0 ? lookups.salesPeople.get(Number(d.SalesPersonCode)) ?? null : null;
    const header = {
      CompanyId: company.id,
      CompanyName: company.name,
      DocKey: `${company.id}-${entity.name}-${d.DocEntry}`,
      DocType: entity.label,
      DocNum: d.DocNum ?? null,
      DocLabel: `${entity.sign < 0 ? 'NC' : 'F'} ${d.DocNum ?? ''} · ${txt(d.CardName) ?? ''}`.trim(),
      DocDate: typeof d.DocDate === 'string' ? d.DocDate.slice(0, 10) : null,
      CardCode: txt(d.CardCode),
      CardName: txt(d.CardName),
      SalesPersonName: salesPerson ?? 'Sin comprador',
      DocCurrency: txt(d.DocCurrency),
    };
    if (!lines) {
      out.push({ ...header, NetAmount: entity.sign * (num(d.DocTotal) - num(d.VatSum) + num(d.WTAmount)) });
      continue;
    }
    const discount = 1 - num(d.DiscountPercent) / 100;
    for (const l of d.DocumentLines ?? []) {
      const code = txt(l.ItemCode);
      out.push({
        ...header,
        NetAmount: entity.sign * num(l.LineTotal) * discount,
        ItemCode: code,
        ItemLabel: code ? (txt(l.ItemDescription) ? `${code} · ${txt(l.ItemDescription)}` : code) : txt(l.ItemDescription) ?? 'Servicio',
        ItemGroup: code ? lookups.itemGroups?.get(code) ?? 'Sin grupo' : 'Servicios',
        Quantity: entity.sign * num(l.Quantity),
        WarehouseCode: txt(l.WarehouseCode),
        CostingCode: txt(l.CostingCode) ?? 'Sin centro de costo',
        UnitPrice: num(l.UnitPrice ?? l.Price),
      });
    }
  }
  return out;
}
