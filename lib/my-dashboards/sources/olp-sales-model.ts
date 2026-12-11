/**
 * Interactive model of `olp_sales_summary` (pure).
 *
 * Facts are SAP invoices (+) and credit notes (−) of ONE LATAM PHARMA, read
 * from the company Service Layer (GET only). Header facts carry one row per
 * document; line facts (needed for product and units) one row per line.
 *
 * Net sales (local currency, before VAT):
 *   - header: DocTotal − VatSum + WTAmount (withholdings are not a sales
 *     reduction; the result equals the line totals plus freight expenses);
 *   - line:   LineTotal.
 * No cost, gross profit, margin or purchase-price field is ever copied.
 */
import { ABROAD, departmentOf, zoneOf } from './colombia-regions';
import type { FactRow, SourceModel } from '../model';

export const OLP_COMPANY_LABEL = 'ONE LATAM PHARMA';

export const OLP_SALES_MODEL: SourceModel = {
  dimensions: [
    { key: 'company', label: 'Empresa', filterable: true, groupable: true, kind: 'text' },
    { key: 'zone', label: 'Zona', filterable: true, groupable: true, kind: 'text' },
    { key: 'department', label: 'Departamento', filterable: true, groupable: true, kind: 'text' },
    { key: 'city', label: 'Ciudad', filterable: true, groupable: true, kind: 'text' },
    { key: 'salesperson', label: 'Vendedor', filterable: true, groupable: true, kind: 'text' },
    { key: 'customer', label: 'Cliente', filterable: true, groupable: true, kind: 'text' },
    { key: 'invoice', label: 'Documento', filterable: false, groupable: true, kind: 'text' },
    { key: 'product', label: 'Producto', filterable: true, groupable: true, kind: 'text', lineLevel: true },
    { key: 'month', label: 'Mes', filterable: true, groupable: true, kind: 'month' },
    { key: 'date', label: 'Fecha', filterable: false, groupable: true, kind: 'date' },
  ],
  measures: [
    { key: 'net_sales', label: 'Venta neta (sin IVA)', aggregations: ['sum', 'avg', 'min', 'max', 'count'], defaultAggregation: 'sum', format: 'money' },
    { key: 'invoices', label: 'Documentos', aggregations: ['count'], defaultAggregation: 'count', format: 'count', distinctOf: 'doc' },
    { key: 'units', label: 'Unidades', aggregations: ['sum', 'avg', 'min', 'max'], defaultAggregation: 'sum', format: 'number', lineLevel: true },
  ],
  hierarchies: [
    { key: 'sales', label: 'Empresa › zona › vendedor › cliente › documento', levels: ['company', 'zone', 'salesperson', 'customer', 'invoice'] },
    { key: 'geo', label: 'Zona › departamento › ciudad › cliente', levels: ['zone', 'department', 'city', 'customer'] },
  ],
  dateDimension: 'date',
  maxMonths: 12,
  maxLineMonths: 3,
  maxFacts: 20000,
};

export interface SapTaxExtension {
  StateS?: string | null;
  CityS?: string | null;
  CountryS?: string | null;
}

export interface SapSalesDocumentFull {
  DocEntry?: number;
  DocNum?: number;
  DocDate?: string;
  CardCode?: string;
  CardName?: string;
  SalesPersonCode?: number;
  DocTotal?: number;
  VatSum?: number;
  WTAmount?: number;
  Cancelled?: string;
  TaxExtension?: SapTaxExtension | null;
  DocumentLines?: Array<{ ItemCode?: string; ItemDescription?: string; LineTotal?: number; Quantity?: number }>;
}

export const OLP_HEADER_SELECT = 'DocEntry,DocNum,DocDate,CardCode,CardName,SalesPersonCode,DocTotal,VatSum,WTAmount,Cancelled,TaxExtension';
export const OLP_LINE_SELECT = 'DocEntry,DocNum,DocDate,CardCode,CardName,SalesPersonCode,Cancelled,TaxExtension,DocumentLines';

/** Service Layer paths for a validated window (dates are YYYY-MM-DD, never user text). */
export function olpFactPaths(window: { from: string; to: string }, lines: boolean): { invoices: string; creditNotes: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(window.from) || !/^\d{4}-\d{2}-\d{2}$/.test(window.to)) throw new Error('invalid window');
  const select = lines ? OLP_LINE_SELECT : OLP_HEADER_SELECT;
  const filter = `$filter=DocDate ge '${window.from}' and DocDate le '${window.to}'`;
  // $orderby keeps the Service Layer paging stable: without it some documents repeat and others are
  // skipped (PRUEBAS 2026-12-10: 5.985 purchase orders read as 5.411 to 5.630 distinct ones).
  return { invoices: `Invoices?$select=${select}&${filter}&$orderby=DocEntry`, creditNotes: `CreditNotes?$select=${select}&${filter}&$orderby=DocEntry` };
}

function text(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s || null;
}

function titleCity(value: unknown): string {
  const s = text(value);
  if (!s) return 'Sin ciudad';
  return s.toLocaleLowerCase('es-CO').replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toLocaleUpperCase('es-CO'));
}

/**
 * SAP documents -> facts (pure). Cancelled documents are skipped. Credit notes
 * subtract (negative net sales and units). Only declared keys are produced.
 */
export function buildOlpFacts(
  invoices: readonly SapSalesDocumentFull[],
  creditNotes: readonly SapSalesDocumentFull[],
  salesPeople: ReadonlyMap<number, string>,
  lines: boolean
): FactRow[] {
  const out: FactRow[] = [];
  const walk = (docs: readonly SapSalesDocumentFull[], sign: 1 | -1, kind: 'FV' | 'NC') => {
    for (const d of docs) {
      if (d.Cancelled === 'tYES') continue;
      const date = String(d.DocDate ?? '').slice(0, 10);
      const tax = d.TaxExtension ?? {};
      const zone = zoneOf(tax.CountryS, tax.StateS);
      const code = d.SalesPersonCode;
      const base: FactRow = {
        company: OLP_COMPANY_LABEL,
        zone,
        department: departmentOf(tax.CountryS, tax.StateS),
        city: zone === ABROAD ? ABROAD : titleCity(tax.CityS),
        salesperson: (code != null && salesPeople.get(Number(code))) || (code != null && code >= 0 ? `Vendedor ${code}` : 'Sin vendedor'),
        customer: text(d.CardName) ?? text(d.CardCode) ?? 'Sin cliente',
        invoice: `${kind} ${d.DocNum ?? d.DocEntry ?? ''}`.trim(),
        month: date.slice(0, 7) || null,
        date: date || null,
        doc: `${kind}${d.DocEntry ?? ''}`,
      };
      if (!lines) {
        out.push({ ...base, net_sales: sign * (Number(d.DocTotal ?? 0) - Number(d.VatSum ?? 0) + Number(d.WTAmount ?? 0)) });
        continue;
      }
      for (const line of d.DocumentLines ?? []) {
        out.push({
          ...base,
          product: `${text(line.ItemCode) ?? ''} ${text(line.ItemDescription) ?? ''}`.trim() || 'Sin artículo',
          net_sales: sign * Number(line.LineTotal ?? 0),
          units: sign * Number(line.Quantity ?? 0),
        });
      }
    }
  };
  walk(invoices, 1, 'FV');
  walk(creditNotes, -1, 'NC');
  return out;
}
