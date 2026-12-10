/**
 * Data source `olp_sales_summary`: ONE LATAM PHARMA net sales (invoices minus
 * credit notes, before VAT) by company, zone, department, city, salesperson,
 * customer, document, product, month or date (model: ./olp-sales-model.ts).
 *
 * Read path: the SAP Service Layer of the company (sap_endpoints), the same one
 * the "Venta diaria" dashboard uses; in testing it points to the PRUEBAS copy of
 * the OLP database. Read only (GET). Only declared dimensions and measures are
 * copied into the facts: SAP fields such as GrossProfit, costs or purchase
 * prices are never read into them.
 *
 * Who: the viewer must have a company_user in OLP (company of the catalog row)
 * and match a data_source_access rule (checked before this runs).
 */
import { z } from 'zod';
import type { SourceDataset } from '../types';
import { timeParamsShape } from '../time-intelligence';
import { analyticsParamsShape } from '../analytics';

/** Dimension / measure / hierarchy keys of the interactive model (sources/olp-sales-model.ts). */
export const OLP_DIMENSION_KEYS = ['company', 'zone', 'department', 'city', 'salesperson', 'customer', 'invoice', 'product', 'month', 'date'] as const;
export const OLP_MEASURE_KEYS = ['net_sales', 'invoices', 'units'] as const;
export const OLP_HIERARCHY_KEYS = ['sales', 'geo'] as const;
const AGG = ['sum', 'avg', 'count', 'min', 'max'] as const;

export const olpSalesParams = z
  .object({
    groupBy: z.enum(OLP_DIMENSION_KEYS).default('month'),
    months: z.number().int().min(1).max(12).default(6),
    limit: z.number().int().min(1).max(200).default(15),
    measure: z.enum(OLP_MEASURE_KEYS).optional(),
    agg: z.enum(AGG).optional(),
    drill: z.enum(OLP_HIERARCHY_KEYS).optional(),
    sparkline: z.boolean().optional(),
    rows: z.enum(OLP_DIMENSION_KEYS).optional(),
    columns: z.enum(OLP_DIMENSION_KEYS).optional(),
    values: z.enum(OLP_MEASURE_KEYS).optional(),
    ...timeParamsShape,
    ...analyticsParamsShape,
  })
  .strict()
  .refine(
    (p) =>
      !(p.groupBy === 'product' || p.rows === 'product' || p.columns === 'product' || p.measure === 'units' || p.values === 'units') ||
      p.months <= 3,
    { message: 'by product or units, at most 3 months' }
  );

export type OlpSalesParams = z.infer<typeof olpSalesParams>;

/** First day of the window (months back, including the current one) and today, as YYYY-MM-DD. */
export function salesWindow(months: number, today: Date = new Date()): { from: string; to: string } {
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - (months - 1), 1));
  return { from: start.toISOString().slice(0, 10), to: today.toISOString().slice(0, 10) };
}

export interface SalesPerson {
  SalesEmployeeCode?: number;
  SalesEmployeeName?: string;
}

export function salesPeopleMap(people: readonly SalesPerson[]): Map<number, string> {
  const names = new Map<number, string>();
  for (const s of people) if (s.SalesEmployeeCode != null) names.set(Number(s.SalesEmployeeCode), String(s.SalesEmployeeName ?? '').trim());
  return names;
}
