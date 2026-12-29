/** Companies whose invoices without order need a warehouse per line, as in SAPSEND. 2 = Laboratorios Ryan. */
const COMPANY_WAREHOUSES: Readonly<Record<number, string>> = { 2: 'MPR01' };

/** purchase_company_config.default_warehouse wins; null leaves the warehouse to SAP. */
export function invoiceWarehouse(companyId: number, configured: string | null | undefined): string | null {
  return configured?.trim() || COMPANY_WAREHOUSES[companyId] || null;
}

export function withWarehouse<T extends object>(lines: readonly T[], warehouse: string | null): (T & { WarehouseCode?: string })[] {
  return lines.map((line) => (warehouse ? { ...line, WarehouseCode: warehouse } : line));
}
