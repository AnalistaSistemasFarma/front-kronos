import { describe, expect, it } from 'vitest';
import { matchDescription, normalizeDescription, searchTokens } from './descriptionMatch';
import { preferPriceList, rankLine, type HistoryInfo, type ItemInfo } from './itemPrediction';
import { learnedConsistent, withLearned, type LearnedMapping } from './learnedMappings';

/**
 * Davita PO 54147 (OLP, 2026-12-01): «AMIODARONA CLORHIDRATO 150mg/3 ml SOL. INY» was mounted as bupivacaína
 * (27 %) while amiodarona scored 46 %. Causes: the salt «clorhidrato» was taken as the active ingredient, and the
 * price-list order moved the low-score item first.
 */
const item = (ItemCode: string, ItemName: string, o: Partial<ItemInfo> = {}): ItemInfo => ({ ItemCode, ItemName, active: true, pack: 1, stock: 0, ...o });
const AMIO = 'AMIODARONA CLORHIDRATO 150mg/3 ml SOL. INY';
const ITEMS = new Map<string, ItemInfo>([
  ['10199', item('10199', 'CLORHIDRATO DE BUPIVACAINA 5MG/10ML SOL INY VIAL CAJA X 25', { pack: 25, stock: 14191 })],
  ['10656', item('10656', 'AMIODARONA CLORHIDRATO 150MG/3ML INY INST AMP CAJA X 6', { pack: 6 })],
  ['11115', item('11115', 'AMIODARONA CLORHIDRATO 150MG/3ML AMP INST CAJA X 25', { pack: 25 })],
]);

describe('salts are not the active ingredient', () => {
  it('search token is the ingredient, not the salt', () => {
    expect(searchTokens(normalizeDescription(AMIO))).toEqual(['amiodarona']);
    expect(searchTokens(normalizeDescription('CLONIDINA CLORHIDRATO 150 mcg'))).toEqual(['clonidina']);
    expect(searchTokens(normalizeDescription('FENITOINA SODICA 250 mg/ 5 ml'))).toEqual(['fenitoina']);
  });
  it('bupivacaína does not match amiodarona; amiodarona does', () => {
    const po = normalizeDescription(AMIO);
    expect(matchDescription(po, ITEMS.get('10199')!.ItemName).ingredientOk).toBe(false);
    expect(matchDescription(po, ITEMS.get('10656')!.ItemName)).toMatchObject({ ingredientOk: true, strengthOk: true, ingredientShare: 1 });
  });
  it('the salt does not lower the share of the plain item', () => {
    const po = normalizeDescription('AMLODIPINO BESILATO TAB. x5mg (TAB)');
    expect(po.strengths).toEqual(['5mg']);
    expect(matchDescription(po, 'AMLODIPINO 5MG TAB INST CAJA X 30')).toMatchObject({ ingredientShare: 1, strengthOk: true });
  });
  it('a strength glued to «x» is read', () => {
    expect(normalizeDescription('LOPERAMIDA CLORHIDRATO TABLETA x2mg (TAB)').strengths).toEqual(['2mg']);
    expect(normalizeDescription('GLUCONATO DE CALCIO SOL. INY. 10% AMP. x10ml (AMP)').strengths).toEqual(['10ml']);
  });
  it('what follows «sin» is not an ingredient', () => {
    expect(normalizeDescription('LIDOCAINA CLORHIDRATO 2% SIN EPINEFRINA X 10 ml').ingredients).toEqual(['lidocaina', 'clorhidrato']);
  });
});

describe('combinations the PO did not ask for', () => {
  it('flags the extra ingredient', () => {
    const po = normalizeDescription('ACETAMINOFEN 500 mg');
    expect(matchDescription(po, 'ACETAMINOFEN 500MG+CAFEINA 65MG TAB INST CAJA X 48').extraIngredient).toBe(true);
    expect(matchDescription(po, 'ACETAMINOFEN 500MG TAB INST CAJA X 300').extraIngredient).toBe(false);
    expect(matchDescription(normalizeDescription('VALSARTAN + AMLODIPINO 80/5'), 'VALSARTAN+AMLODIPINO 80MG+5MG TAB').extraIngredient).toBe(false);
  });
  it('the single-ingredient item wins over a best-selling combination', () => {
    const items = new Map<string, ItemInfo>([
      ['12493', item('12493', 'AMLODIPINO 10MG+VALSARTAN 320MG+HIDROCLOROTIAZIDA 25MG TAB INST CAJA X 28', { stock: 1680 })],
      ['12910', item('12910', 'AMLODIPINO 10MG TAB INST CAJA X 30')],
    ]);
    const sales = new Map([['12493', { docs: 40, prices: [900], lastDate: '2026-11-20' }]]);
    const p = rankLine({ ItemDescription: 'AMLODIPINO 10MG TAB', Quantity: 600, UnitPrice: 65 }, { barcode: [], catalog: [], master: ['12493', '12910'] }, items, new Map(), sales);
    expect(p.candidates[0].ItemCode).toBe('12910');
    expect(p.candidates.find((c) => c.ItemCode === '12493')?.reason).toMatch(/Combinación con otro principio activo/);
  });
});

describe('Davita PO 54147 line 2', () => {
  const signals = { barcode: [], catalog: [], master: ['10199', '10656', '11115'] };
  const sales = new Map([['10199', { docs: 30, prices: [2456], lastDate: '2026-11-20' }]]);

  it('the master search no longer brings bupivacaína, and if it did it is excluded', () => {
    const p = rankLine({ ItemDescription: AMIO, Quantity: 30, UnitPrice: 2396 }, signals, ITEMS, new Map(), sales);
    expect(p.candidates.map((c) => c.ItemCode)).not.toContain('10199');
    expect(['10656', '11115']).toContain(p.candidates[0].ItemCode);
  });

  it('a bupivacaína in the customer history is heavily penalized', () => {
    const history = new Map<string, HistoryInfo>([['10199', { ItemCode: '10199', ItemName: 'CLORHIDRATO DE BUPIVACAINA 5MG/10ML SOL INY VIAL', lastDate: '2026-10-01', lastPrice: 2396, prices: [2396], times: 4, source: 'factura' }]]);
    const p = rankLine({ ItemDescription: AMIO, Quantity: 30, UnitPrice: 2396 }, signals, ITEMS, history, sales);
    expect(p.candidates[0].ItemCode).not.toBe('10199');
    const bupi = p.candidates.find((c) => c.ItemCode === '10199');
    if (bupi) {
      expect(bupi.reason).toMatch(/Principio activo distinto/);
      expect(bupi.score).toBeLessThan(p.candidates[0].score);
    }
  });

  it('after validation the order is the score order; the list price only breaks ties', () => {
    const c = (ItemCode: string, score: number, ListPrice: number, history = false) => ({ ItemCode, score, reason: 'r', line: { ListPrice }, ...(history ? { history } : {}) });
    const out = preferPriceList([c('10656', 0.46, 0), c('11115', 0.42, 0), c('10199', 0.27, 2811)]);
    expect(out.map((x) => x.ItemCode)).toEqual(['10656', '11115', '10199']);
    expect(preferPriceList([c('A', 0.5, 0), c('B', 0.5, 100), c('H', 0.5, 0, true)]).map((x) => x.ItemCode)).toEqual(['H', 'B', 'A']);
  });

  it('a learned mapping to another active ingredient is not applied; a consistent one still wins', () => {
    const mapping = (itemCode: string, itemName: string): LearnedMapping => ({
      id: 7, keyType: 'cliente', keyValue: 'M000118', itemCode, itemName, factor: 1, description: AMIO, createdBy: 'Ana', updatedAt: '2026-11-30T10:00:00.000Z', reason: '',
    });
    expect(learnedConsistent(AMIO, ITEMS.get('10199')!.ItemName)).toBe(false);
    expect(learnedConsistent(AMIO, ITEMS.get('11115')!.ItemName)).toBe(true);
    const prediction = rankLine({ ItemDescription: AMIO, Quantity: 30, UnitPrice: 2396 }, signals, ITEMS, new Map(), sales);
    const row = { input: { ClientCode: 'M000118', ItemDescription: AMIO }, prediction };
    const [bad] = withLearned([row], [mapping('10199', ITEMS.get('10199')!.ItemName)]);
    expect(bad.learned).toBeUndefined();
    expect(bad.prediction.candidates[0].ItemCode).not.toBe('10199');
    const [good] = withLearned([row], [mapping('11115', ITEMS.get('11115')!.ItemName)]);
    expect(good.prediction.candidates[0].ItemCode).toBe('11115');
    expect(good.prediction.confidence).toBe('alta');
  });
});
