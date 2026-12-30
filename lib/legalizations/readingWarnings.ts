import { invoiceIssues, lineIssues, type LegalizationCatalog, type ReadInvoice } from './invoiceReading';

/** What the person should look at after an agent read the invoices. It does not stop the draft: SAP is reviewed anyway. PURE. */

/** They travel in one column of the execution history (2000 characters). */
const MAX_CHARS = 1500;

const nameOf = (invoice: ReadInvoice) => [invoice.supplierName || 'Proveedor sin identificar', invoice.documentNumber].filter(Boolean).join(' ');

export function readingWarnings(invoices: ReadInvoice[], catalog: LegalizationCatalog, recorded: Record<string, string>): string[] {
  return invoices.flatMap((invoice) => {
    // A missing supplier has its own task.
    const issues = [...invoiceIssues({ ...invoice, supplierRegistered: undefined }, invoices, catalog, recorded), ...invoice.lines.flatMap((l) => lineIssues(l, catalog))];
    if (invoice.lines.some((l) => l.confidence === 'low')) issues.push('El asistente tiene dudas con el concepto, el impuesto o el centro de costo.');
    return issues.length ? [`${nameOf(invoice)}: ${[...new Set(issues)].join(' ')}`] : [];
  });
}

export function savedWarnings(warnings: string[]): { warnings: string[] } {
  const kept: string[] = [];
  let size = 0;
  for (const warning of warnings) {
    if (size + warning.length > MAX_CHARS) {
      kept.push(`Y ${warnings.length - kept.length} más.`);
      break;
    }
    kept.push(warning);
    size += warning.length;
  }
  return { warnings: kept };
}

export function parseWarnings(json: string | null | undefined): string[] {
  try {
    const { warnings } = JSON.parse(json ?? '') as { warnings?: unknown };
    return Array.isArray(warnings) ? warnings.map(String) : [];
  } catch {
    return [];
  }
}
