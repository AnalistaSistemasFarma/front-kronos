import { describe, expect, it } from 'vitest';
import type { TableColumn, TableRow } from '../requests-general/tableField';
import { buildDraft, hasDraftMark, type DraftFacts } from './draft';

const LABELS = ['Fecha Factura', 'Número de Factura', 'NIT', 'Base', 'Valor Impuesto', 'Valor', 'Centro de Costo', 'Cuenta', 'Código Concepto', 'Código Impuesto', 'Observación'];
const columns: TableColumn[] = LABELS.map((label, i) => ({ key: `c${i}`, label, type: 'text', required: false }));
const row = (changes: Record<string, unknown> = {}): TableRow => {
  const cells: Record<string, unknown> = {
    'Fecha Factura': '2026-12-07', 'Número de Factura': 'CEM 1641', NIT: '900300400', Base: 21852, 'Valor Impuesto': 1748, Valor: 23600,
    'Centro de Costo': '8000', Cuenta: '52952005', 'Código Concepto': 'B529520', 'Código Impuesto': 'IMP_CONS', Observación: 'Almuerzo; REVISAR: facturada al NIT 1', ...changes, // english-check-ignore: SAP field name
  };
  return Object.fromEntries(LABELS.map((label, i) => [`c${i}`, cells[label]]));
};
const facts: DraftFacts = {
  catalog: {
    companyName: 'EMPRESA DEMO', companyNit: '800100200', habits: [], costCenters: [{ code: '8000', name: 'COMERCIAL' }],
    concepts: [{ code: 'B529520', name: 'RELACIONES PUBLICAS', account: '52952005' }, { code: 'Otros', name: 'Otros', account: '' }],
    taxCodes: [{ code: 'IMP_CONS', name: 'CONSUMO', rate: 8 }, { code: 'IV19\u001f_SE', name: 'IVA 19%', rate: 19 }],
  },
  creditor: { code: '123LG', name: 'PERSONA DEMO' },
  suppliers: { '900300400': { registered: true, cardCode: '900300400', cardName: 'CAFE DEMO', city: '', usualCostCenter: null, usualConcept: null } },
  recorded: {}, headerAccount: '23359502', series: 23, taxesToCost: new Set(['IMP_CONS']),
};
const build = (rows: TableRow[], changes: Partial<DraftFacts> = {}) =>
  buildDraft({ requestId: 10300, columns, rows, facts: { ...facts, ...changes }, sapUser: 'demo', today: '2026-12-29' });

describe('buildDraft', () => {
  it('fills the header and the line as accounting does', () => {
    const { problems, draft } = build([row(), row({ 'Número de Factura': 'B2', 'Código Impuesto': 'IV19_SE', Base: 1000, 'Valor Impuesto': 0, Valor: 1000 })]);
    expect(problems).toEqual([]);
    expect(draft?.header).toMatchObject({ U_Estado: 1, U_CardCode: '123LG', U_VlrAntesIva: 22852, U_VlrImpuesto: 1748, U_VlrTotal: 24600, U_AcctCode: '23359502', U_Series: 23, U_Comentario: 'SOLICITUD SYNERLINK 10300' }); // english-check-ignore: SAP field name
    expect(draft?.lines[0]).toMatchObject({ U_IdDocumento: 'CEM1641', U_CodeIva: 'IMP_CONS', U_VlrIva: 1748, U_AplicaIvaMayVlr: 'Y', U_Comentario: 'Almuerzo' }); // english-check-ignore: SAP field name
    expect(draft?.lines[1]).toMatchObject({ U_CodeIva: 'IV19\u001f_SE', U_VlrIva: null, U_AplicaIvaMayVlr: 'N' });
  });
  it('never builds a partial draft and says which rows are wrong', () => {
    const { problems, draft } = build([row(), row({ NIT: '901000111' }), row({ NIT: '901000111', 'Centro de Costo': '' })]);
    expect(draft).toBeNull();
    expect(problems).toEqual(['Filas 2 y 3: el proveedor con NIT 901000111 no está registrado en SAP.', 'Fila 3: falta el centro de costo o no está activo en SAP.']);
  });
  it.each([
    [{ Valor: 23601 }, 'la base más el impuesto no da el valor'],
    [{ Valor: 0, Base: 0, 'Valor Impuesto': 0 }, 'falta el valor'],
    [{ 'Fecha Factura': '' }, 'falta la fecha'],
    [{ 'Código Impuesto': 'IVA_99' }, 'falta el código de impuesto'],
    [{ 'Código Concepto': 'Otros', Cuenta: '' }, 'falta la cuenta'],
  ])('stops with %o', (changes, message) => {
    expect(build([row(changes)]).problems[0]).toContain(message);
  });
  it('uses the account of the table when the concept has none', () => {
    expect(build([row({ 'Código Concepto': 'Otros' })]).draft?.lines[0].U_AcctCode).toBe('52952005');
  });
  it('stops an invoice that SAP already has, a missing creditor and an empty table', () => {
    expect(build([row()], { recorded: { '900300400|CEM1641': '3219' } }).problems[0]).toContain('legalización 3219');
    expect(build([row()], { creditor: null }).problems).toEqual(['El acreedor de la solicitud no existe en SAP.']);
    expect(build([]).problems).toEqual(['La Tabla Legalizaciones no tiene facturas.']);
  });
});

it('the mark belongs to one request only', () => {
  expect(hasDraftMark('SOLICITUD SYNERLINK 10300', 10300)).toBe(true);
  expect(hasDraftMark('SOLICITUD SYNERLINK 103001', 10300)).toBe(false);
});
