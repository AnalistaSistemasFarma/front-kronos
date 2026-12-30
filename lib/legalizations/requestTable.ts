import type { TableColumn, TableRow } from '../requests-general/tableField';
import type { FieldValues, FormField } from '../requests-general/requestForm';
import { TABLE_FIELD_TYPE, parseTableConfig } from '../requests-general/tableField';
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
    { matches: named('concepto'), value: concept?.name ?? '' },
    // SAP codes go alone in their column: that is what the SAP draft needs, without splitting any text.
    { matches: named('codigo concepto', 'codigo de concepto'), value: concept?.code ?? '', remark: 'concepto' },
    { matches: named('cuenta', 'cuenta contable'), value: concept?.account ?? '', remark: 'cuenta' },
    { matches: named('centro de costo'), value: line.costCenter, remark: 'centro de costo' },
    { matches: named('base'), value: base, remark: 'base' },
    { matches: named('impuesto'), value: tax?.name ?? '' },
    { matches: named('codigo impuesto', 'codigo de impuesto'), value: codeKey(line.taxCode), remark: 'impuesto' },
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
    invoice.supplierRegistered === false && 'REVISAR: proveedor no registrado en SAP',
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

/** Sum of each money column. A column with nothing in it has no total. */
export function tableTotals(columns: TableColumn[], rows: TableRow[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const column of columns.filter((c) => c.type === 'money')) {
    const amounts = rows.map((r) => r[column.key]).filter((v) => v !== undefined && v !== null && v !== '').map(Number).filter(Number.isFinite);
    if (amounts.length) totals[column.key] = amounts.reduce((sum, n) => sum + n, 0);
  }
  return totals;
}

/** Reads a cell by the name of its column, whatever its key is. The first name that the table has wins. */
export function columnReader(columns: TableColumn[]) {
  return (row: TableRow, ...names: string[]) => {
    const column = names.map((name) => findColumn(columns, name)).find(Boolean);
    return column ? row[column.key] : undefined;
  };
}

const findColumn = (columns: TableColumn[], name: string) => columns.find((c) => plain(c.label) === name);

/** Total of the legalization, from its "Valor" column. */
export function legalizationTotal(columns: TableColumn[], rows: TableRow[]): number {
  const value = findColumn(columns, 'valor');
  return value ? (tableTotals([{ ...value, type: 'money' }], rows)[value.key] ?? 0) : 0;
}

/** Rows whose base plus tax is not their value: 1-based numbers. Rows without a base are not checked. */
export function rowsThatDoNotAddUp(columns: TableColumn[], rows: TableRow[]): number[] {
  const [base, tax, value] = ['base', 'valor impuesto', 'valor'].map((name) => findColumn(columns, name));
  if (!base || !tax || !value) return [];
  return rows.flatMap((row, i) => {
    if (row[base.key] === undefined || row[base.key] === '') return [];
    return Math.abs(Number(row[base.key]) + Number(row[tax.key] ?? 0) - Number(row[value.key] ?? 0)) > 1 ? [i + 1] : [];
  });
}

/** The legalization table of the form, when the answers show it, and the field with the amount to pay. */
export function legalizationFields(visibleFields: FormField[]) {
  const table = visibleFields.find((f) => f.field_type === TABLE_FIELD_TYPE && isLegalizationTable(f.field_label, parseTableConfig(f.config_json).columns));
  return table ? { table, columns: parseTableConfig(table.config_json).columns, amount: visibleFields.find((f) => plain(f.field_label) === 'valor a pagar') } : null;
}

/** SAP code of the creditor: the answer is stored as "123LG - NAME". */
export function creditorCode(visibleFields: FormField[], values: FieldValues): string {
  const field = visibleFields.find((f) => f.field_type === 'sap_business_partners' && plain(f.field_label) === 'acreedor');
  const value = field ? values[field.id] : undefined;
  return typeof value === 'string' ? value.split(' - ')[0].trim() : '';
}

/**
 * Problems between the table and the amount to pay. Paying less is allowed (a partial refund, or a card that is
 * only legalized); paying more than the invoices is not.
 */
export function legalizationErrors(visibleFields: FormField[], values: FieldValues): Record<string, string> {
  const found = legalizationFields(visibleFields);
  const rows = found && values[found.table.id];
  if (!found || !Array.isArray(rows)) return {};
  const errors: Record<string, string> = {};
  const wrong = rowsThatDoNotAddUp(found.columns, rows);
  if (wrong.length) errors[`field_${found.table.id}`] = `La base más el impuesto no da el valor en ${wrong.length === 1 ? 'la fila' : 'las filas'} ${wrong.join(', ')}.`;
  const total = legalizationTotal(found.columns, rows);
  if (found.amount && total > 0 && Number(values[found.amount.id] ?? 0) > total) {
    errors[`field_${found.amount.id}`] = `No puede ser mayor que el total de las facturas ($ ${total.toLocaleString('es-CO')}).`;
  }
  return errors;
}
