import type { TableColumn, TableRow } from '../requests-general/tableField';
import { codeKey, lineTotal, type InvoiceLine, type LegalizationCatalog, type ReadInvoice } from './invoiceReading';

/** Bridge between the invoices read by the agent and the legalization table of the payment request. PURE. */

const plain = (label: string) =>
  label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

/** The table is recognized by its name and columns, not by an id: ids differ between testing and production. */
export function isLegalizationTable(label: string, columns: TableColumn[]): boolean {
  const names = columns.map((c) => plain(c.label));
  return plain(label).includes('legalizacion') && ['nit', 'concepto', 'valor'].every((n) => names.includes(n));
}

type Cell = string | number;

/** What the table has no column for goes in the remarks, so accounting sees it without changing the form. */
function remarks(invoice: ReadInvoice, line: InvoiceLine, catalog: LegalizationCatalog): string {
  const concept = catalog.concepts.find((c) => c.code === line.conceptCode);
  return [
    invoice.documentNumber && `Factura ${invoice.documentNumber}`,
    invoice.issueDate && `fecha ${invoice.issueDate}`,
    `base ${Math.round(line.base)}`,
    `impuesto ${codeKey(line.taxCode) || 'sin código'} ${Math.round(line.tax)}`,
    concept && `concepto ${concept.code}`,
    concept?.account && `cuenta ${concept.account}`,
    line.costCenter && `centro de costo ${line.costCenter}`,
  ].filter(Boolean).join('; ');
}

function cells(invoice: ReadInvoice, line: InvoiceLine, catalog: LegalizationCatalog): [test: (name: string) => boolean, value: Cell][] {
  return [
    [(n) => n === 'fecha', invoice.issueDate],
    [(n) => n === 'nit', invoice.supplierNit],
    [(n) => n === 'nombre del tercero', invoice.supplierName],
    [(n) => n === 'concepto', catalog.concepts.find((c) => c.code === line.conceptCode)?.name ?? ''],
    [(n) => n === 'ciudad', invoice.city],
    [(n) => n === 'valor', Math.round(lineTotal(line))],
    [(n) => n.startsWith('observacion'), remarks(invoice, line, catalog)],
  ];
}

/** One row for each tax of each invoice. A value that does not fit the type of its column is left for the person. */
export function tableRowsFromInvoices(invoices: ReadInvoice[], columns: TableColumn[], catalog: LegalizationCatalog): TableRow[] {
  return invoices.flatMap((invoice) =>
    invoice.lines.map((line) => {
      const values = cells(invoice, line, catalog);
      const row: TableRow = {};
      for (const column of columns) {
        const value = values.find(([test]) => test(plain(column.label)))?.[1];
        if (value === undefined || value === '') continue;
        const numeric = column.type === 'money' || column.type === 'number';
        if (numeric && typeof value !== 'number') continue;
        if (!numeric && column.type !== 'text' && column.type !== 'date') continue;
        row[column.key] = numeric ? value : String(value);
      }
      return row;
    })
  );
}
