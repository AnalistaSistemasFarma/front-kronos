import { describe, expect, it } from 'vitest';
import {
  agentContext,
  agentReadingInstruction,
  chunk,
  cityName,
  fillGaps,
  summarizePerson,
  documentKey,
  invoiceIssues,
  invoiceKey,
  isAcceptedInvoiceFile,
  lineIssues,
  nitDigits,
  parseAmount,
  parseReading,
  sameNit,
  summarizeHabits,
  type LegalizationCatalog,
} from './invoiceReading';

const catalog: LegalizationCatalog = {
  companyName: 'EMPRESA DEMO',
  companyNit: '800100200',
  concepts: [
    { code: 'B529520', name: 'GASTOS DE REPRES. Y RELACIONES PUBLICAS', account: '52952005' },
    { code: 'Otros', name: 'Otros', account: '' },
  ],
  taxCodes: [
    { code: 'IMP_CONS', name: 'IMPUESTO AL CONSUMO', rate: 8 },
    { code: 'IV19\u001f_SE', name: 'IVA 19% SERVICIOS', rate: 19 },
    { code: 'IVEX_CP', name: 'IVA EXCLUIDO COMPRAS', rate: 0 },
  ],
  costCenters: [{ code: '8000', name: 'COMERCIAL' }],
  habits: [{ nit: '900300400', name: 'CAFE DEMO', concept: 'B529520', taxCode: 'IV19\u001f_SE', costCenter: '8000', times: 3 }],
};

const reply = (invoice: Record<string, unknown> = {}, line: Record<string, unknown> = {}) =>
  JSON.stringify({
    invoices: [
      {
        fileName: 'a.pdf', readable: true, supplierNit: '900.300.400-1', supplierName: 'CAFE DEMO', documentNumber: 'CEM-164111',
        issueDate: '2026-12-07', buyerNit: '800100200-3', city: 'Bogotá', total: 23600, note: '',
        lines: [{ description: 'Alimentos', conceptCode: 'b529520', taxCode: 'IMP_CONS', costCenter: '8000', base: 21852, tax: 1748, confidence: 'high', reason: '', ...line }],
        ...invoice,
      },
    ],
  });
const one = (invoice?: Record<string, unknown>, line?: Record<string, unknown>) => parseReading(reply(invoice, line), catalog)[0];

describe('identifiers', () => {
  it('drops the check digit only when it has a dash', () => {
    expect(nitDigits('900.300.400-1')).toBe('900300400');
    expect(nitDigits('900300400')).toBe('900300400');
  });
  it('matches a NIT that carries the check digit without a dash', () => {
    expect(sameNit('8001002003', '800100200')).toBe(true);
    expect(sameNit('800100201', '800100200')).toBe(false);
    expect(sameNit('', '800100200')).toBe(false);
  });
  it('compares document numbers without separators but keeps the letter O apart from zero', () => {
    expect(documentKey('CEM-164111')).toBe(documentKey('cem 164111'));
    expect(documentKey('O84C-090211')).not.toBe(documentKey('084C090211'));
  });
  it('accepts PDF, Word and photos', () => {
    expect(['a.pdf', 'a.DOCX', 'a.jpeg', 'a.heic'].every(isAcceptedInvoiceFile)).toBe(true);
    expect(isAcceptedInvoiceFile('a.exe')).toBe(false);
  });
});

describe('parseAmount', () => {
  it.each([[21852, 21852], ['$ 21.852', 21852], ['21.852,50', 21852.5], ['21,852.50', 21852.5], ['1748,5', 1748.5], ['', 0], [null, 0]])('%s', (raw, expected) => {
    expect(parseAmount(raw)).toBe(expected);
  });
});

describe('parseReading', () => {
  it('returns the SAP spelling of the codes', () => {
    expect(one().lines[0].conceptCode).toBe('B529520');
    expect(one({}, { taxCode: 'IV19_SE' }).lines[0].taxCode).toBe('IV19\u001f_SE');
  });
  it('drops codes that do not exist in SAP', () => {
    const line = one({}, { conceptCode: 'INVENTED', taxCode: 'IVA_99', costCenter: '1234' }).lines[0];
    expect([line.conceptCode, line.taxCode, line.costCenter]).toEqual(['', '', '']);
  });
  it('treats an unknown confidence as low and an impossible date as missing', () => {
    expect(one({}, { confidence: 'sure' }).lines[0].confidence).toBe('low');
    expect(one({ issueDate: '07/12/2026' }).issueDate).toBe('');
  });
  it('rejects an answer that is not the expected JSON', () => {
    expect(() => parseReading('hola', catalog)).toThrow();
    expect(() => parseReading('null', catalog)).toThrow();
    expect(() => parseReading('{"lines":[]}', catalog)).toThrow();
  });
});

describe('checks', () => {
  it('has nothing to report for a correct invoice', () => {
    const invoice = one();
    expect(invoiceIssues(invoice, [invoice], catalog)).toEqual([]);
    expect(lineIssues(invoice.lines[0], catalog)).toEqual([]);
  });
  it('finds a tax that does not match its rate', () => {
    expect(lineIssues(one({}, { tax: 4152 }).lines[0], catalog)).toEqual(['El valor del impuesto no corresponde a la tarifa del 8 %.']);
  });
  it('finds lines that do not add up to the invoice', () => {
    const invoice = one({ total: 23667 });
    expect(invoiceIssues(invoice, [invoice], catalog)).toEqual(['Las líneas no suman el total de la factura.']);
  });
  it('finds an invoice billed to somebody else', () => {
    const invoice = one({ buyerNit: '222222222222' });
    expect(invoiceIssues(invoice, [invoice], catalog)[0]).toContain('no aparece a nombre de EMPRESA DEMO');
    expect(invoiceIssues(invoice, [invoice], { ...catalog, companyNit: '' })).toEqual([]);
  });
  it('finds repeated invoices, in the list and in SAP', () => {
    const invoice = one();
    const again = one({ documentNumber: 'CEM 164111' });
    expect(invoiceIssues(invoice, [invoice, again], catalog)).toEqual(['Esta factura está repetida en la lista.']);
    expect(invoiceIssues(invoice, [invoice], catalog, { [invoiceKey(invoice)]: '3219' })[0]).toContain('legalización 3219');
  });
  it('asks for what is missing', () => {
    const invoice = one({ readable: false, supplierNit: '', documentNumber: '', issueDate: '', lines: [] });
    expect(invoiceIssues(invoice, [invoice], catalog)).toHaveLength(5);
  });
});

describe('agent request', () => {
  it('sends clean tax codes, only the ones accounting uses', () => {
    const context = agentContext(catalog, '8000');
    expect(context.taxCodes.map((t) => t.code)).toEqual(['IV19_SE']);
    expect(context.supplierHistory[0].taxCode).toBe('IV19_SE');
    expect(agentContext({ ...catalog, habits: [] }, '').taxCodes).toHaveLength(3);
  });
  it('names the files and forbids any other action', () => {
    const text = agentReadingInstruction(31, 'EMPRESA DEMO', ['a.pdf', 'b.jpg'], '8000');
    expect(text).toContain('a.pdf, b.jpg');
    expect(text).toContain('{"dispatchId":31,"invoices":[{"fileName":"",');
    expect(text).toContain('dispatchId es 31');
    expect(text).toContain('El centro de costo es 8000');
    expect(text).toContain('No consultes ni modifiques SAP');
  });
  it('summarizes the history by supplier, most frequent first', () => {
    const row = { nit: '1', name: 'A', concept: 'C1', taxCode: 'T1', costCenter: '8000' };
    const habits = summarizeHabits([{ ...row, concept: 'C2' }, row, row, { ...row, nit: '' }], 1);
    expect(habits).toEqual([{ ...row, times: 2 }]);
  });
  it('splits the files by message', () => {
    expect(chunk([1, 2, 3, 4, 5], 4)).toEqual([[1, 2, 3, 4], [5]]);
  });
});

describe('history of the person', () => {
  const past = (costCenter: string, comment = 'PEAJE') => ({ concept: 'B529520', taxCode: 'IMP_CONS', costCenter, comment });
  it('finds the usual cost center and keeps examples of the expenses', () => {
    const history = summarizePerson([past('8000'), past('8000', 'TAXI'), past('8000'), past('1300')]);
    expect(history.usualCostCenter).toEqual({ code: '8000', share: 0.75 });
    expect(history.habits[0]).toMatchObject({ costCenter: '8000', times: 3, examples: ['PEAJE', 'TAXI'] });
    expect(summarizePerson([]).usualCostCenter).toBeNull();
  });
  it('fills only the empty cost centers and says why', () => {
    const history = summarizePerson(Array.from({ length: 10 }, () => past('8000')));
    const empty = one({}, { costCenter: '' });
    const [filled, kept] = fillGaps([empty, one()], history, {}, catalog);
    expect(filled.lines[0]).toMatchObject({ costCenter: '8000', confidence: 'medium' });
    expect(filled.lines[0].reason).toContain('la persona lo usó en el 100 %');
    expect(kept.lines[0]).toEqual(one().lines[0]);
  });
  it('asks to confirm when the person works for several areas', () => {
    const history = summarizePerson([past('8000'), past('8000'), past('1300')]);
    expect(fillGaps([one({}, { costCenter: '' })], history, {}, catalog)[0].lines[0].confidence).toBe('low');
  });
  it('never suggests a cost center that is not active in SAP', () => {
    const [line] = fillGaps([one({}, { costCenter: '' })], summarizePerson([past('0000')]), {}, catalog)[0].lines;
    expect(line.costCenter).toBe('');
  });
  it('completes the city, the cost center and the concept with what SAP knows of the supplier', () => {
    const suppliers = { '900300400': { registered: true, city: 'Cali', usualCostCenter: { code: '8000', share: 0.6 }, usualConcept: { code: 'B529520', share: 1 } } };
    const nobody = summarizePerson([]);
    const [filled] = fillGaps([one({ city: '' }, { costCenter: '', conceptCode: '' })], nobody, suppliers, catalog);
    expect(filled.city).toBe('Cali');
    expect(filled.lines[0]).toMatchObject({ costCenter: '8000', conceptCode: 'B529520', confidence: 'low' });
    expect(filled.lines[0].reason).toContain('este proveedor lo usó en el 60 %');
    expect(fillGaps([one()], nobody, suppliers, catalog)[0].city).toBe('Bogotá');
  });
  it('says when SAP does not have the supplier, and stays quiet when SAP did not answer', () => {
    const unknown = { '900300400': { registered: false, city: '', usualCostCenter: null, usualConcept: null } };
    const [invoice] = fillGaps([one()], summarizePerson([]), unknown, catalog);
    expect(invoiceIssues(invoice, [invoice], catalog)[0]).toContain('NIT 900300400 no está registrado en SAP');
    const [silent] = fillGaps([one()], summarizePerson([]), {}, catalog);
    expect(invoiceIssues(silent, [silent], catalog)).toEqual([]);
  });
  it('writes the city as people do', () => {
    expect(['BOGOTA', 'SANTIAGO DE CALI', ''].map(cityName)).toEqual(['Bogotá', 'Santiago De Cali', '']);
  });
});
