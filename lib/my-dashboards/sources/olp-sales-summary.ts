/**
 * Data source `olp_sales_summary`: ONE LATAM PHARMA net sales (invoices minus
 * credit notes, before VAT) grouped by month, customer, salesperson or product.
 *
 * Read path: the SAP Service Layer of the company (sap_endpoints), the same one
 * the "Venta diaria" dashboard uses; in testing it points to the PRUEBAS copy of
 * the OLP database. Read only (GET). Only the aggregated columns `group`,
 * `net_sales` and `documents` leave this module: SAP fields such as GrossProfit,
 * costs or purchase prices are never copied into the rows.
 *
 * Who: the viewer must have a company_user in OLP (company of the catalog row)
 * and match a data_source_access rule (checked before this runs).
 */
import { z } from 'zod';
import type { SourceDataset } from '../types';

export const olpSalesParams = z
  .object({
    groupBy: z.enum(['month', 'customer', 'salesperson', 'product']).default('month'),
    months: z.number().int().min(1).max(12).default(6),
    limit: z.number().int().min(1).max(50).default(15),
  })
  .strict()
  .refine((p) => p.groupBy !== 'product' || p.months <= 3, {
    message: 'by product, at most 3 months',
  });

export type OlpSalesParams = z.infer<typeof olpSalesParams>;

/** Header fields read from SAP (no line detail, no costs). */
export interface SapSalesDocument {
  DocEntry?: number;
  DocDate?: string;
  CardCode?: string;
  CardName?: string;
  SalesPersonCode?: number;
  DocTotal?: number;
  VatSum?: number;
  Cancelled?: string;
  DocumentLines?: Array<{ ItemCode?: string; ItemDescription?: string; LineTotal?: number }>;
}

export interface SalesPerson {
  SalesEmployeeCode?: number;
  SalesEmployeeName?: string;
}

/** First day of the window (months back, including the current one) and today, as YYYY-MM-DD. */
export function salesWindow(months: number, today: Date = new Date()): { from: string; to: string } {
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - (months - 1), 1));
  return { from: start.toISOString().slice(0, 10), to: today.toISOString().slice(0, 10) };
}

const HEADER_SELECT = 'DocEntry,DocDate,CardCode,CardName,SalesPersonCode,DocTotal,VatSum,Cancelled';

/** Service Layer paths (dates are validated YYYY-MM-DD, never user text). */
export function salesPaths(params: OlpSalesParams, window: { from: string; to: string }): { invoices: string; creditNotes: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(window.from) || !/^\d{4}-\d{2}-\d{2}$/.test(window.to)) throw new Error('invalid window');
  const select = params.groupBy === 'product' ? 'DocEntry,DocDate,Cancelled,DocumentLines' : HEADER_SELECT;
  const filter = `$filter=DocDate ge '${window.from}' and DocDate le '${window.to}'`;
  return { invoices: `Invoices?$select=${select}&${filter}`, creditNotes: `CreditNotes?$select=${select}&${filter}` };
}

function netOf(doc: SapSalesDocument): number {
  return Number(doc.DocTotal ?? 0) - Number(doc.VatSum ?? 0);
}

/**
 * Aggregates invoices (+) and credit notes (−) into {group, net_sales, documents} (pure).
 * Cancelled documents are ignored. Only these three keys are produced.
 */
export function aggregateOlpSales(
  params: OlpSalesParams,
  invoices: readonly SapSalesDocument[],
  creditNotes: readonly SapSalesDocument[],
  salesPeople: readonly SalesPerson[] = []
): SourceDataset {
  const names = new Map<number, string>();
  for (const s of salesPeople) if (s.SalesEmployeeCode != null) names.set(Number(s.SalesEmployeeCode), String(s.SalesEmployeeName ?? '').trim());
  const groups = new Map<string, { net: number; docs: Set<string> }>();
  const add = (key: string, amount: number, docId: string) => {
    const g = groups.get(key) ?? { net: 0, docs: new Set<string>() };
    g.net += amount;
    g.docs.add(docId);
    groups.set(key, g);
  };
  const walk = (docs: readonly SapSalesDocument[], sign: 1 | -1, kind: string) => {
    for (const d of docs) {
      if (d.Cancelled === 'tYES') continue;
      const docId = `${kind}${d.DocEntry ?? ''}`;
      if (params.groupBy === 'product') {
        for (const line of d.DocumentLines ?? []) {
          const key = `${String(line.ItemCode ?? '').trim()} ${String(line.ItemDescription ?? '').trim()}`.trim() || 'Sin artículo';
          add(key, sign * Number(line.LineTotal ?? 0), docId);
        }
        continue;
      }
      const key =
        params.groupBy === 'month'
          ? String(d.DocDate ?? '').slice(0, 7) || 'Sin fecha'
          : params.groupBy === 'customer'
            ? String(d.CardName ?? d.CardCode ?? '').trim() || 'Sin cliente'
            : names.get(Number(d.SalesPersonCode)) || (d.SalesPersonCode != null && d.SalesPersonCode >= 0 ? `Vendedor ${d.SalesPersonCode}` : 'Sin vendedor');
      add(key, sign * netOf(d), docId);
    }
  };
  walk(invoices, 1, 'I');
  walk(creditNotes, -1, 'C');

  let rows = [...groups.entries()].map(([group, g]) => ({ group, net_sales: Math.round(g.net), documents: g.docs.size }));
  const total = rows.reduce((acc, r) => acc + r.net_sales, 0);
  let truncated = false;
  if (params.groupBy === 'month') {
    rows.sort((a, b) => a.group.localeCompare(b.group));
  } else {
    rows.sort((a, b) => b.net_sales - a.net_sales);
    truncated = rows.length > params.limit;
    rows = rows.slice(0, params.limit);
  }
  const label = { month: 'Mes', customer: 'Cliente', salesperson: 'Vendedor', product: 'Producto' }[params.groupBy];
  return {
    columns: [
      { key: 'group', label },
      { key: 'net_sales', label: 'Venta neta (sin IVA)', numeric: true },
      { key: 'documents', label: 'Documentos', numeric: true },
    ],
    rows,
    summary: { label: 'Venta neta (sin IVA)', value: total, format: 'money' },
    truncated,
  };
}
