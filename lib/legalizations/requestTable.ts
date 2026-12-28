import type { TableColumn, TableRow } from '../requests-general/tableField';
import { codeKey, lineTotal, sameNit, type InvoiceLine, type LegalizationCatalog, type ReadInvoice } from './invoiceReading';

/** Bridge between the invoices read by the agent and the legalization table of the payment request. PURE. */

const plain = (label: string) =>
  label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

/** The table is recognized by its name and columns, not by an id: ids differ between testing and production. */
export function isLegalizationTable(label: string, columns: TableColumn[]): boolean {
  const names = columns.map((c) => plain(c.label));
  return plain(label).includes('legalizacion') && ['nit', 'concepto', 'valor'].every((n) => names.includes(n));
}

type Cell = string | number;
type Entry = { matches: (name: string) => boolean; value: Cell; /** How it reads in the remarks when the table has no column for it. */ remark?: string };

const named = (...names: string[]) => (name: string) => names.includes(name);
const withName = (code: string, name: string | undefined) => (code && name ? `${code} - ${name}` : code);

function entriesOf(invoice: ReadInvoice, line: InvoiceLine, catalog: LegalizationCatalog): Entry[] {
  const concept = catalog.concepts.find((c) => c.code === line.conceptCode);
  const tax = catalog.taxCodes.find((t) => t.code === line.taxCode);
  const total = Math.round(lineTotal(line));
  const base = Math.round(line.base);
  return [
    { matches: named('numero de factura', 'factura'), value: invoice.documentNumber, remark: 'Factura' },
    { matches: named('fecha', 'fecha de factura', 'fecha factura'), value: invoice.issueDate, remark: 'fecha' },
    { matches: named('nit'), value: invoice.supplierNit },
    { matches: named('nombre del tercero'), value: invoice.supplierName },
    { matches: named('concepto'), value: withName(concept?.code ?? '', concept?.name) },
    { matches: named('cuenta', 'cuenta contable'), value: concept?.account ?? '', remark: 'cuenta' },
    { matches: named('centro de costo'), value: line.costCenter, remark: 'centro de costo' },
    { matches: named('base'), value: base, remark: 'base' },
    { matches: named('impuesto'), value: withName(codeKey(line.taxCode), tax?.name), remark: 'impuesto' },
    // Base, tax and total are rounded so that they always add up.
    { matches: named('valor impuesto', 'valor del impuesto'), value: total - base, remark: 'valor del impuesto' },
    { matches: named('valor', 'valor total'), value: total },
    { matches: named('ciudad'), value: invoice.city },
  ];
}

/** What the invoice was for, who it was billed to when it is not the company, and the data without a column. */
function remarks(invoice: ReadInvoice, line: InvoiceLine, catalog: LegalizationCatalog, missing: Entry[]): string {
  const otherBuyer = catalog.companyNit && !sameNit(invoice.buyerNit, catalog.companyNit);
  return [
    line.description,
    otherBuyer && (invoice.buyerNit ? `REVISAR: facturada al NIT ${invoice.buyerNit}, no a ${catalog.companyName}` : `REVISAR: no aparece a nombre de ${catalog.companyName}`),
    ...missing.filter((e) => e.remark && e.value !== '').map((e) => `${e.remark} ${e.value}`),
  ].filter(Boolean).join('; ');
}

/** One row for each tax of each invoice. A value that does not fit the type of its column is left for the person. */
export function tableRowsFromInvoices(invoices: ReadInvoice[], columns: TableColumn[], catalog: LegalizationCatalog): TableRow[] {
  return invoices.flatMap((invoice) =>
    invoice.lines.map((line) => {
      const entries = entriesOf(invoice, line, catalog);
      const names = columns.map((c) => plain(c.label));
      const missing = entries.filter((e) => !names.some(e.matches));
      const row: TableRow = {};
      columns.forEach((column, i) => {
        const value = names[i].startsWith('observacion') ? remarks(invoice, line, catalog, missing) : entries.find((e) => e.matches(names[i]))?.value;
        if (value === undefined || value === '') return;
        const numeric = column.type === 'money' || column.type === 'number';
        if (numeric && typeof value !== 'number') return;
        if (!numeric && column.type !== 'text' && column.type !== 'date') return;
        row[column.key] = numeric ? value : String(value);
      });
      return row;
    })
  );
}
