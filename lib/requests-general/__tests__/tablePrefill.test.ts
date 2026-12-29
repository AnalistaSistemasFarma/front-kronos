import { describe, expect, it } from 'vitest';
import { applyTablePrefill, applyTablePrefillWithMemory, cellKey, parsePrefill, type PrefillField, type PrefillMemory } from '../tablePrefill';
import { parseTableConfig, serializeTableConfig, type TableRow } from '../tableField';

// 2026-12-28: each area of the export clarification receives the order's products without typing them.

const PRODUCTS = 'Productos de la orden de compra';
const cfg = (prefill: unknown) => JSON.stringify({ columns: [{ key: 'articulo', label: 'Artículo', type: 'sap_items' }], prefill });

const fields: PrefillField[] = [
  { id: 1, field_label: PRODUCTS, field_type: 'table', config_json: JSON.stringify({ columns: [] }) },
  {
    id: 2,
    field_label: '[Planeación] Inventario de materiales',
    field_type: 'table',
    config_json: cfg({ from: PRODUCTS, copy: ['articulo'], expand: { column: 'material', values: ['Etiqueta', 'Inserto', 'Plegadiza'] } }),
  },
  { id: 3, field_label: '[Dirección Técnica] Condiciones', field_type: 'table', config_json: cfg({ from: PRODUCTS, copy: ['articulo'] }) },
  {
    id: 4,
    field_label: '[Compras] Compra de material',
    field_type: 'table',
    config_json: cfg({ from: '[Planeación] Inventario de materiales', copy: ['articulo', 'material'], where: { column: 'falta_material', equals: true } }),
  },
  { id: 5, field_label: 'Cliente', field_type: 'sap_business_partners', config_json: null },
];

const order = [
  { ['articulo']: 'PTAM0157 - AMPICILINA 1g NICARAGUA', cantidad: 7370 },
  { ['articulo']: 'PTCP0157 - CEFEPIME 1g NICARAGUA', cantidad: 3670 },
];

describe('table prefill', () => {
  it('each area receives the products once: Planeación one row per material, Dirección Técnica one per item', () => {
    const out = applyTablePrefill(fields, new Map<number, TableRow[]>([[1, order]]));
    expect(out.get(2)).toHaveLength(6);
    expect(out.get(2)?.[0]).toEqual({ ['articulo']: order[0]['articulo'], material: 'Etiqueta' });
    expect(out.get(3)).toEqual([{ ['articulo']: order[0]['articulo'] }, { ['articulo']: order[1]['articulo'] }]);
    expect(out.has(4)).toBe(false); // nothing marked as missing yet
  });

  it('never overwrites what an area wrote and adds only the new item when the order changes', () => {
    const planning = [{ ['articulo']: 'ptam0157', material: 'Etiqueta', ['inv1_cantidad']: 500, inv1_version: 'V3' }];
    const out = applyTablePrefill(fields, new Map<number, TableRow[]>([[1, [order[0]]], [2, planning]]));
    const rows = out.get(2)!;
    expect(rows[0]).toEqual(planning[0]);
    expect(rows.map((r) => r.material)).toEqual(['Etiqueta', 'Inserto', 'Plegadiza']);
  });

  it('Compras only receives the materials Planeación marked as missing, and is stable afterwards', () => {
    const planning = [
      { ['articulo']: order[0]['articulo'], material: 'Etiqueta', falta_material: true },
      { ['articulo']: order[0]['articulo'], material: 'Inserto', falta_material: false },
    ];
    const first = applyTablePrefill(fields, new Map<number, TableRow[]>([[1, [order[0]]], [2, planning]]));
    const purchases = first.get(4)!;
    expect(purchases).toEqual([{ ['articulo']: order[0]['articulo'], material: 'Etiqueta' }]);
    const again = applyTablePrefill(fields, new Map<number, TableRow[]>([[1, [order[0]]], [2, first.get(2)!], [4, purchases], [3, first.get(3)!]]));
    expect(again.size).toBe(0);
  });

  it('rows without the copied value are not copied, and empty placeholder rows are replaced', () => {
    const out = applyTablePrefill(fields, new Map<number, TableRow[]>([[1, [{ ['articulo']: '', cantidad: 1 }, order[1]]], [3, [{}]]]));
    expect(out.get(3)).toEqual([{ ['articulo']: order[1]['articulo'] }]);
  });

  it('ignores invalid or missing configuration', () => {
    expect(parsePrefill(null)).toBeNull();
    expect(parsePrefill('{bad')).toBeNull();
    expect(parsePrefill(JSON.stringify({ prefill: { from: 'X', copy: [] } }))).toBeNull();
    const self: PrefillField[] = [{ id: 9, field_label: 'T', field_type: 'table', config_json: cfg({ from: 'T', copy: ['articulo'] }) }];
    expect(applyTablePrefill(self, new Map<number, TableRow[]>([[9, order]])).size).toBe(0);
  });

  it('compares items by SAP code', () => {
    expect(cellKey('PTAM0157 - AMPICILINA')).toBe(cellKey(' ptam0157 '));
    expect(cellKey({ ItemCode: 'PTAM0157' })).toBe('PTAM0157');
  });
});

describe('table prefill with memory (review of 2026-12-29)', () => {
  const ARTS: PrefillField = {
    id: 6,
    field_label: '[Artes] Autorización',
    field_type: 'table',
    config_json: cfg({ from: PRODUCTS, copy: ['articulo'], expand: { column: 'material', values: ['Etiqueta', 'Inserto'] } }),
  };
  const all = [...fields, ARTS];
  const item = order[0]['articulo'];

  it('a row the area deleted is not copied again', () => {
    const first = applyTablePrefillWithMemory(all, new Map<number, TableRow[]>([[1, [order[0]]]]), new Map());
    expect(first.rows.get(6)).toHaveLength(2);
    // Artes deletes «Inserto» (the product has no insert) and saves.
    const arts = first.rows.get(6)!.filter((r) => r.material !== 'Inserto');
    const again = applyTablePrefillWithMemory(all, new Map<number, TableRow[]>([[1, [order[0]]], [6, arts]]), first.memory);
    expect(again.rows.has(6)).toBe(false);
  });

  it('Compras loses an untouched row when Planeación unmarks it, and keeps one it already worked on', () => {
    const planning = (missing: boolean) => [
      { ['articulo']: item, material: 'Etiqueta', falta_material: missing },
      { ['articulo']: item, material: 'Inserto', falta_material: true },
    ];
    const first = applyTablePrefillWithMemory(all, new Map<number, TableRow[]>([[1, [order[0]]], [2, planning(true)]]), new Map());
    expect(first.rows.get(4)).toHaveLength(2);
    const purchases = first.rows.get(4)!.map((r) => (r.material === 'Inserto' ? { ...r, ['solicitud_compra']: 'SC-1' } : r));
    const after = applyTablePrefillWithMemory(
      all,
      new Map<number, TableRow[]>([[1, [order[0]]], [2, planning(false)], [4, purchases]]),
      first.memory
    );
    expect(after.rows.get(4)).toEqual([{ ['articulo']: item, material: 'Inserto', ['solicitud_compra']: 'SC-1' }]);
    expect(after.forgotten.get(4)).toHaveLength(1);
    // Marked again: it comes back.
    const back = applyTablePrefillWithMemory(
      all,
      new Map<number, TableRow[]>([[1, [order[0]]], [2, planning(true)], [4, after.rows.get(4)!]]),
      after.memory
    );
    expect(back.rows.get(4)?.map((r) => r.material)).toEqual(['Inserto', 'Etiqueta']);
  });

  it('rows that existed before the memory are remembered, not duplicated', () => {
    const memory: PrefillMemory = new Map();
    const r = applyTablePrefillWithMemory(all, new Map<number, TableRow[]>([[1, [order[0]]], [3, [{ ['articulo']: item }]]]), memory);
    expect(r.rows.has(3)).toBe(false);
    expect(r.memory.get(3)?.size).toBe(1);
  });
});

describe('table config keeps the keys the flow editor does not manage', () => {
  it('prefill survives a parse and serialize round trip', () => {
    const json = cfg({ from: PRODUCTS, copy: ['articulo'] });
    const parsed = parseTableConfig(json);
    const back = JSON.parse(serializeTableConfig(parsed.columns, parsed.extra));
    expect(back.prefill).toEqual({ from: PRODUCTS, copy: ['articulo'] });
    expect(back.columns[0].key).toBe('articulo');
  });
});
