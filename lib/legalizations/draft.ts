import type { TableColumn, TableRow } from '../requests-general/tableField';
import { codeKey, invoiceKey, nitDigits, parseAmount, type LegalizationCatalog, type SupplierFacts } from './invoiceReading';
import { columnReader } from './requestTable';

/** Draft of the legalization in SAP, from the approved table of the payment request. PURE. */

export const CREATE_DRAFT_ACTION = 'legalization.create_draft';

/** State of the header in SAP (U_Estado). */
export const DRAFT_STATES: Record<number, string> = { 1: 'Borrador', 2: 'Pendiente de aprobación', 3: 'Contabilizada', 4: 'Cancelada', 5: 'Aprobada' };
export const CANCELLED_STATE = 4;

const COMMENT_MAX = 100;

export interface DraftFacts {
  catalog: LegalizationCatalog;
  /** Business partner of the person who is paid back. */
  creditor: { code: string; name: string } | null;
  suppliers: Record<string, SupplierFacts>;
  /** Legalization that already has each invoice, by invoiceKey. */
  recorded: Record<string, string>;
  /** Account and series that accounting uses in the header. */
  headerAccount: string;
  series: number | null;
  /** Tax codes (codeKey) that are added to the cost instead of being deducted. */
  taxesToCost: ReadonlySet<string>;
}

/** Text that links the SAP draft to its request. */
export const draftMark = (requestId: number) => `SYNERLINK ${requestId}`;
export const hasDraftMark = (comment: unknown, requestId: number) => /SYNERLINK (\d+)/.exec(String(comment ?? ''))?.[1] === String(requestId);

type SapFields = Record<string, string | number | null>;
/** Header and lines without their numbers: SAP numbers them when they are created. */
export interface LegalizationDraft {
  header: SapFields;
  lines: SapFields[];
  total: number;
}

const list = (numbers: number[]) => (numbers.length > 1 ? `${numbers.slice(0, -1).join(', ')} y ${numbers[numbers.length - 1]}` : String(numbers[0]));

/** Everything that stops the draft, in the words of accounting, or the draft itself. Never a partial draft. */
export function buildDraft(input: {
  requestId: number;
  columns: TableColumn[];
  rows: TableRow[];
  facts: DraftFacts;
  sapUser: string;
  today: string;
}): { problems: string[]; draft: LegalizationDraft | null } {
  const { requestId, columns, rows, facts, sapUser, today } = input;
  const { catalog } = facts;
  const cell = columnReader(columns);
  const byProblem = new Map<string, number[]>();
  const general: string[] = [];
  const lines: SapFields[] = [];

  if (!rows.length) general.push('La Tabla Legalizaciones no tiene facturas.');
  if (!facts.creditor) general.push('El acreedor de la solicitud no existe en SAP.');
  if (!facts.headerAccount || facts.series === null) general.push('No hay legalizaciones contabilizadas en SAP para tomar la cuenta y la serie.');

  rows.forEach((row, index) => {
    const problem = (text: string) => byProblem.set(text, [...(byProblem.get(text) ?? []), index + 1]);
    const text = (...names: string[]) => String(cell(row, ...names) ?? '').trim();
    const nit = nitDigits(text('nit'));
    const documentNumber = text('numero de factura', 'factura');
    const date = text('fecha factura', 'fecha de factura', 'fecha');
    const concept = catalog.concepts.find((c) => codeKey(c.code) === codeKey(text('codigo concepto', 'codigo de concepto')));
    const tax = catalog.taxCodes.find((t) => codeKey(t.code) === codeKey(text('codigo impuesto', 'codigo de impuesto')));
    const costCenter = catalog.costCenters.find((c) => c.code === text('centro de costo'));
    const account = concept?.account || text('cuenta', 'cuenta contable');
    const [base, taxValue, value] = [['base'], ['valor impuesto', 'valor del impuesto'], ['valor', 'valor total']].map((names) => parseAmount(cell(row, ...names)));
    const supplier = facts.suppliers[nit];

    if (!nit) problem('falta el NIT');
    else if (!supplier?.registered || !supplier.cardCode) problem(`el proveedor con NIT ${nit} no está registrado en SAP`);
    if (!documentNumber) problem('falta el número de factura');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) problem('falta la fecha de la factura');
    if (!concept) problem('falta el código de concepto o no existe en SAP');
    else if (!account) problem('falta la cuenta');
    if (!tax) problem('falta el código de impuesto o no está activo en SAP');
    if (!costCenter) problem('falta el centro de costo o no está activo en SAP');
    if (value <= 0) problem('falta el valor');
    else if (Math.abs(base + taxValue - value) > 0.01) problem('la base más el impuesto no da el valor');
    const recordedIn = facts.recorded[invoiceKey({ supplierNit: nit, documentNumber })];
    if (recordedIn) problem(`la factura ya está en la legalización ${recordedIn} de SAP`);
    if (!supplier?.cardCode || !concept || !tax || !costCenter) return;

    const remarks = text('observacion y o detalle de transaccion', 'observacion', 'observaciones');
    lines.push({
      U_Fecha: date, // english-check-ignore: SAP field name
      U_CardCode: supplier.cardCode,
      U_CardName: supplier.cardName ?? '',
      U_CodeConcepto: concept.code, // english-check-ignore: SAP field name
      U_IdDocumento: documentNumber.replace(/\s+/g, ''), // english-check-ignore: SAP field name
      U_AcctCode: account,
      U_Currency: 'COP',
      U_VlrGasto: base, // english-check-ignore: SAP field name
      U_VlrAntIVA: base,
      // The code goes as SAP has it: some carry an invisible character.
      U_CodeIva: tax.code,
      U_VlrIva: taxValue || null,
      U_AplicaIvaMayVlr: facts.taxesToCost.has(codeKey(tax.code)) ? 'Y' : 'N', // english-check-ignore: SAP field name
      U_VlrConIva: value, // english-check-ignore: SAP field name
      U_AplicaRetenciones: 'N', // english-check-ignore: SAP field name
      U_RetAsumidas: 'N', // english-check-ignore: SAP field name
      U_VlrTotal: value,
      U_ProfitCode: costCenter.code,
      U_Comentario: remarks.split('; ').filter((part) => !part.startsWith('REVISAR')).join('; ').slice(0, COMMENT_MAX), // english-check-ignore: SAP field name
    });
  });

  const problems = [...general, ...[...byProblem].map(([text, numbers]) => `${numbers.length > 1 ? 'Filas' : 'Fila'} ${list(numbers)}: ${text}.`)];
  if (problems.length || !facts.creditor) return { problems, draft: null };

  const sum = (field: string) => lines.reduce((total, line) => total + Number(line[field] ?? 0), 0);
  const total = sum('U_VlrTotal');
  return {
    problems,
    draft: {
      total,
      lines,
      header: {
        U_Currency: 'COP',
        U_Fecha: today, // english-check-ignore: SAP field name
        U_Estado: 1, // english-check-ignore: SAP field name
        U_CardCode: facts.creditor.code,
        U_CardName: facts.creditor.name,
        U_Comentario: `SOLICITUD ${draftMark(requestId)}`, // english-check-ignore: SAP field name
        U_TipoContabi: 'Comun', // english-check-ignore: SAP field name
        U_DocRate: 1,
        U_VlrAntesIva: sum('U_VlrAntIVA'), // english-check-ignore: SAP field name
        U_VlrImpuesto: sum('U_VlrIva'), // english-check-ignore: SAP field name
        U_VlrTotal: total,
        U_AcctCode: facts.headerAccount,
        U_UserCode: sapUser,
        U_FechActualiSAP: today, // english-check-ignore: SAP field name
        U_Origen: 'SAP', // english-check-ignore: SAP field name
        U_Series: facts.series,
      },
    },
  };
}
