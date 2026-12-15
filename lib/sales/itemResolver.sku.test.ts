import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rankLine, type ItemInfo } from './itemPrediction';
import { SKU_FIELDS, skuKeys } from './itemResolver';

/**
 * SKU of the item master (OLP field «SKU Proveedor»): customer POs (Cruz Verde, 2026-12-01) print another
 * company's code for the item; OLP keeps it in that field. Data mirrors ONE LATAM PHARMA on 2026-12-01.
 */
/** SAP user field name (external contract). */
const SKU = `U_${SKU_FIELDS[0]}`;
type RawItem = { ItemCode: string; ItemName: string; Frozen: string; SalesItem: string; BarCode: string; [field: string]: string };
const ITEMS: RawItem[] = [
  { ItemCode: '10000', ItemName: 'EPINEFRINA 1MG/1ML AMP CAJA X 100', Frozen: 'tNO', SalesItem: 'tYES', BarCode: '7707234231530', [SKU]: 'PTRY0062' },
  { ItemCode: '10002', ItemName: 'FLUDROCORTISONA 0.1MG TAB USO INST FRASCO X 50', Frozen: 'tNO', SalesItem: 'tYES', BarCode: '4065268066768', [SKU]: '3004944702' },
  { ItemCode: '10004', ItemName: 'ATROPINA SULFATO 1MG/1ML AMP CAJA X 100', Frozen: 'tNO', SalesItem: 'tYES', BarCode: '7707234230069', [SKU]: 'PTRY0021' },
];
const calls: string[] = [];
let hasField = true;
const quoted = (p: string) => [...p.matchAll(/'([^']*)'/g)].map((m) => m[1]);
vi.mock('../sap/serviceLayer', () => ({
  sapGet: async (_s: unknown, p: string) => {
    calls.push(p);
    const vals = quoted(p).map((v) => v.toUpperCase());
    if (p.startsWith('UserFieldsMD?')) return { value: hasField ? [{ Name: SKU_FIELDS[0] }] : [] };
    if (p.startsWith('Items?') && p.includes(`${SKU} eq`)) return { value: ITEMS.filter((x) => vals.includes(x[SKU])) };
    if (p.startsWith('Items?') && p.includes('BarCode eq')) return { value: ITEMS.filter((x) => vals.includes(x.BarCode)) };
    if (p.startsWith('Items?')) return { value: ITEMS.filter((x) => vals.includes(x.ItemCode)) };
    return { value: [] };
  },
  sapGetAll: async () => [],
}));

describe('SKU of the item master', () => {
  beforeEach(async () => {
    calls.length = 0;
    (await import('./itemResolver')).clearResolverCache();
  });

  it('keys: raw code, customer reference and barcode as written, upper case', () => {
    expect(skuKeys({ ItemCode: ' ptry0062 ', ClientCode: '3004944702', Barcode: '' })).toEqual(['PTRY0062', '3004944702']);
    expect(skuKeys({ ItemCode: 'ab' })).toEqual([]);
  });

  it('a PO code equal to the item SKU is a strong key: high confidence, with its reason', async () => {
    const { resolveItems } = await import('./itemResolver');
    const out = await resolveItems({ baseUrl: 'olp', companyDB: 'OLP' } as never, {
      cardCode: 'C800149695', today: '2026-12-01',
      input: [
        { row: 1, ItemCode: '', ClientCode: 'ptry0062', ItemDescription: 'ADRENALINA AMPOLLA', Quantity: 10, UnitPrice: null, WarehouseCode: '' },
        // A 10-digit SKU looks like a barcode: it must still match the SKU.
        { row: 2, ItemCode: '', ClientCode: '3004944702', ItemDescription: 'FLUDROCORTISONA', Quantity: 1, UnitPrice: null, WarehouseCode: '' },
        { row: 3, ItemCode: '', ClientCode: 'NOEXISTE1', ItemDescription: '', Quantity: 1, UnitPrice: null, WarehouseCode: '' },
      ] as never,
    });
    expect(out[0].prediction.candidates[0]?.ItemCode).toBe('10000');
    expect(out[0].prediction.confidence).toBe('alta');
    expect(out[0].prediction.reason).toMatch(/SKU del maestro de artículos/);
    expect(out[1].prediction.candidates[0]?.ItemCode).toBe('10002');
    expect(out[1].prediction.confidence).toBe('alta');
    expect(out[2].prediction.confidence).toBe('ninguna');
    // One bulk read for the SKU, never one per line.
    expect(calls.filter((c) => c.includes(`${SKU} eq`))).toHaveLength(1);
  });

  it('companies without the field do not query it', async () => {
    hasField = false;
    const { resolveItems } = await import('./itemResolver');
    await resolveItems({ baseUrl: 'far', companyDB: 'FAR' } as never, {
      cardCode: 'C1', today: '2026-12-01',
      input: [{ row: 1, ItemCode: '', ClientCode: 'PTRY0062', ItemDescription: '', Quantity: 1, UnitPrice: null, WarehouseCode: '' }] as never,
    });
    expect(calls.some((c) => c.includes(SKU))).toBe(false);
    hasField = true;
  });
});

describe('rankLine with the SKU signal', () => {
  it('two items with the same SKU: not auto-selected', () => {
    const items = new Map<string, ItemInfo>([
      ['A', { ItemCode: 'A', ItemName: 'X CAJA X 10', active: true, pack: 10 }],
      ['B', { ItemCode: 'B', ItemName: 'X CAJA X 100', active: true, pack: 100 }],
    ]);
    const p = rankLine({ ItemDescription: '', Quantity: 1, UnitPrice: null }, { barcode: [], catalog: [], sku: ['A', 'B'], master: [] }, items, new Map());
    expect(p.confidence).not.toBe('alta');
    expect(p.candidates.map((c) => c.ItemCode).sort()).toEqual(['A', 'B']);
  });
});
