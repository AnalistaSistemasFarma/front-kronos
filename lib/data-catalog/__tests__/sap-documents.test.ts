import { describe, expect, it, vi } from 'vitest';
import { SAP_COLUMN_NAMES, sapDocumentRows, sapFamilyPaths, SAP_FAMILIES, type SapDocument } from '../sap-documents';
import { buildCatalogSource, buildModel, type CatalogSapDeps } from '../source-factory';
import { baseCatalogEntry } from '../entry';
import { checkSourceConfig } from '../validate';
import { effectiveModel, aggregate } from '../../my-dashboards/model';
import type { CatalogEntry, Viewer } from '../../my-dashboards/types';
import type { CatalogSourceConfig } from '../types';
import { field } from './fixtures';

/** Same shape as the seed of purchases_summary (2026-12-10-data-catalog-purchases-TEST.sql). */
function purchases(over: Partial<CatalogSourceConfig> = {}): CatalogSourceConfig {
  return {
    sourceId: 4,
    key: 'purchases_summary',
    label: 'Compras',
    originType: 'sap_documents',
    connection: 'sap_sl',
    object: 'purchases',
    dateColumn: 'DocDate',
    maxLookbackMonths: 24,
    maxFacts: 20000,
    maxRows: 500,
    summaryLabel: 'Documentos de compra',
    overrideCode: false,
    version: 1,
    active: true,
    fields: [
      field({ key: 'company', columnName: 'CompanyName', label: 'Empresa', sortOrder: 10 }),
      field({ key: 'supplier', columnName: 'CardName', label: 'Proveedor', sortOrder: 20 }),
      field({ key: 'buyer', columnName: 'SalesPersonName', label: 'Comprador', sortOrder: 30 }),
      field({ key: 'document', columnName: 'DocLabel', label: 'Documento', filterable: false, sortOrder: 40 }),
      field({ key: 'item_group', columnName: 'ItemGroup', label: 'Grupo de artículos', list: false, sortOrder: 50 }),
      field({ key: 'product', columnName: 'ItemLabel', label: 'Producto', list: false, sortOrder: 60 }),
      field({ key: 'net_amount', columnName: 'NetAmount', label: 'Compras netas', kind: 'measure', dataType: 'number', allowedAggs: ['sum', 'avg', 'min', 'max'], defaultAgg: 'sum', filterable: false, groupable: false, format: 'money', sortOrder: 70 }),
      field({ key: 'documents', columnName: 'DocKey', label: 'Documentos', kind: 'measure', dataType: 'text', allowedAggs: ['count'], defaultAgg: 'count', filterable: false, groupable: false, list: false, format: 'count', sortOrder: 80 }),
      field({ key: 'units', columnName: 'Quantity', label: 'Unidades', kind: 'measure', dataType: 'number', allowedAggs: ['sum'], defaultAgg: 'sum', filterable: false, groupable: false, list: false, format: 'number', sortOrder: 90 }),
      field({ key: 'unit_price', columnName: 'UnitPrice', label: 'Precio unitario', kind: 'measure', dataType: 'number', allowedAggs: ['avg', 'min', 'max'], defaultAgg: 'avg', sensitivity: 'sensitive', filterable: false, groupable: false, list: false, format: 'money', sortOrder: 100 }),
    ],
    rules: [{ id: 1, type: 'company', key: null, columnName: 'CompanyId', mapping: {} }],
    ...over,
  };
}

const invoice: SapDocument = {
  DocEntry: 10, DocNum: 500, DocDate: '2026-11-03', CardCode: 'P1', CardName: 'Proveedor Uno', SalesPersonCode: 5, DocCurrency: 'COP',
  DocTotal: 1190, VatSum: 190, WTAmount: 0, DiscountPercent: 10, Cancelled: 'tNO',
  DocumentLines: [
    { ItemCode: 'A1', ItemDescription: 'Ampolla', Quantity: 10, LineTotal: 600, UnitPrice: 60 },
    { ItemCode: null, ItemDescription: 'Flete', Quantity: 0, LineTotal: 511.11 },
  ],
};
const credit: SapDocument = { DocEntry: 3, DocNum: 20, DocDate: '2026-11-20', CardName: 'Proveedor Uno', SalesPersonCode: -1, DocTotal: 119, VatSum: 19, Cancelled: 'tNO', DocumentLines: [{ ItemCode: 'A1', ItemDescription: 'Ampolla', Quantity: 1, LineTotal: 100 }] };
const cancelled: SapDocument = { ...invoice, DocEntry: 11, Cancelled: 'tYES' };

describe('sap_documents rows (Service Layer, GET only)', () => {
  const family = SAP_FAMILIES.get('purchases')!;
  const [inv, cn] = family.entities;
  const lookups = { salesPeople: new Map([[5, 'Compras Ana']]), itemGroups: new Map([['A1', 'Medicamentos']]) };

  it('paths: only validated dates, GET entity names of the family', () => {
    expect(sapFamilyPaths(family, { from: '2026-06-01', to: '2026-12-10' }, false).map((p) => p.path)).toEqual([
      "PurchaseInvoices?$select=DocEntry,DocNum,DocDate,CardCode,CardName,SalesPersonCode,DocCurrency,DocTotal,VatSum,WTAmount,DiscountPercent,Cancelled&$filter=DocDate ge '2026-06-01' and DocDate le '2026-12-10'",
      "PurchaseCreditNotes?$select=DocEntry,DocNum,DocDate,CardCode,CardName,SalesPersonCode,DocCurrency,DocTotal,VatSum,WTAmount,DiscountPercent,Cancelled&$filter=DocDate ge '2026-06-01' and DocDate le '2026-12-10'",
    ]);
    expect(() => sapFamilyPaths(family, { from: "2026-01-01' or 1 eq 1", to: '2026-02-01' }, false)).toThrow();
  });

  it('header: net = DocTotal − VatSum + WTAmount, credit notes subtract, cancelled skipped', () => {
    const company = { id: 3, name: 'ONELATAMPHARMA' };
    const rows = [...sapDocumentRows([invoice, cancelled], inv, company, lookups, false), ...sapDocumentRows([credit], cn, company, lookups, false)];
    expect(rows.map((r) => r.NetAmount)).toEqual([1000, -100]);
    expect(rows[0]).toMatchObject({ CompanyName: 'ONELATAMPHARMA', SalesPersonName: 'Compras Ana', DocKey: '3-PurchaseInvoices-10', DocDate: '2026-11-03' });
    expect(rows[1].SalesPersonName).toBe('Sin comprador');
  });

  it('lines: LineTotal × (1 − header discount), signed quantity, item group lookup, services', () => {
    const rows = sapDocumentRows([invoice], inv, { id: 3, name: 'OLP' }, lookups, true);
    expect(rows.map((r) => Math.round(Number(r.NetAmount)))).toEqual([540, 460]);
    expect(rows[0]).toMatchObject({ ItemGroup: 'Medicamentos', ItemLabel: 'A1 · Ampolla', Quantity: 10, UnitPrice: 60 });
    expect(rows[1]).toMatchObject({ ItemGroup: 'Servicios', ItemLabel: 'Flete' });
    expect(sapDocumentRows([credit], cn, { id: 3, name: 'OLP' }, lookups, true)[0].Quantity).toBe(-1);
  });
});

describe('purchases_summary through the catalog (configuration, not code)', () => {
  const viewer: Viewer = { userId: 'u-nico', email: 'n@gsslatam.com', role: 'admin', companyIds: [3, 8] };
  const entry: CatalogEntry = { id: 4, key: 'purchases_summary', label: 'Compras', description: null, ownerArea: 'Compras', companyScope: 'viewer', companyId: null, allowedColumns: [], excludedColumns: [], rowFilter: 'catalog', maxRows: 500, active: true };

  function make() {
    const getAll = vi.fn(async (companyId: number, path: string) => {
      if (path.startsWith('SalesPersons')) return [{ SalesEmployeeCode: 5, SalesEmployeeName: 'Compras Ana' }];
      if (path.startsWith('Items?')) return [{ ItemCode: 'A1', ItemsGroupCode: 7 }];
      if (path.startsWith('ItemGroups')) return [{ Number: 7, GroupName: 'Medicamentos' }];
      if (path.startsWith('PurchaseInvoices')) return companyId === 3 ? [invoice] : [{ ...invoice, DocEntry: 99, CardName: 'GSS Proveedor' }];
      if (path.startsWith('PurchaseCreditNotes')) return companyId === 3 ? [credit] : [];
      return [];
    });
    const sap: CatalogSapDeps = { enabled: true, companies: async () => [{ id: 3, name: 'ONELATAMPHARMA' }, { id: 8, name: 'GSS' }, { id: 1, name: 'FARMALOGICA S.A.' }], getAll: getAll as unknown as CatalogSapDeps['getAll'] };
    const built = buildCatalogSource(checkSourceConfig(purchases(), SAP_COLUMN_NAMES).config, new Set(SAP_COLUMN_NAMES.map((c) => c.toLowerCase())), { exec: vi.fn(), departmentsOf: async () => [], sap, now: () => new Date('2026-12-10T15:00:00Z') });
    return { built, getAll };
  }

  it('config is valid; user rules are refused for SAP origins', () => {
    expect(checkSourceConfig(purchases(), SAP_COLUMN_NAMES).errors).toEqual([]);
    const bad = purchases({ rules: [{ id: 1, type: 'user_column', key: 'buyer', columnName: 'CardCode', mapping: {} }] });
    expect(checkSourceConfig(bad, SAP_COLUMN_NAMES).errors.join()).toMatch(/solo aplican las reglas de empresa/);
    expect(checkSourceConfig(purchases({ object: 'payroll' }), SAP_COLUMN_NAMES).errors.join()).toMatch(/familia/);
  });

  it('model: line fields are lineLevel, count-only measures count distinct documents', () => {
    const model = buildModel(purchases());
    expect(model.dimensions.find((d) => d.key === 'product')?.lineLevel).toBe(true);
    expect(model.dimensions.find((d) => d.key === 'supplier')?.lineLevel).toBeUndefined();
    expect(model.measures.find((m) => m.key === 'documents')).toMatchObject({ distinctOf: 'documents' });
    expect(model.measures.find((m) => m.key === 'units')?.lineLevel).toBe(true);
    expect(model).toMatchObject({ maxMonths: 12, maxLineMonths: 6 });
  });

  it('only the viewer companies with Service Layer; header facts; unit price only with the grant', async () => {
    const { built, getAll } = make();
    const base = baseCatalogEntry(entry, built);
    expect(base.allowedColumns).not.toContain('unit_price');
    const set = await built.definition.loadFacts!(viewer, { window: { from: '2026-06-01', to: '2026-12-10' }, lines: false }, base, undefined as never);
    const companiesRead = new Set(getAll.mock.calls.map((c) => c[0]));
    expect([...companiesRead].sort()).toEqual([3, 8]);
    expect(getAll.mock.calls.every((c) => !String(c[1]).includes('DocumentLines'))).toBe(true);
    const model = effectiveModel(built.definition.model!, base.allowedColumns);
    const r = aggregate(model, set.facts, { groupBy: ['company'], measures: [{ key: 'net_amount', agg: 'sum' }, { key: 'documents', agg: 'count' }, { key: 'net_amount', agg: 'avg' }], filters: [], dateRange: null, limit: 10 });
    expect(r.rows).toEqual([
      { keys: ['GSS'], values: [1000, 1, 1000] },
      { keys: ['ONELATAMPHARMA'], values: [900, 2, 450] },
    ]);
    expect(set.facts[0]).not.toHaveProperty('unit_price');
  });

  it('line facts when a line field is needed (product, item group, units)', async () => {
    const { built, getAll } = make();
    const base = baseCatalogEntry(entry, built);
    const set = await built.definition.loadFacts!({ ...viewer, companyIds: [3] }, { window: { from: '2026-09-01', to: '2026-12-10' }, lines: true }, base, undefined as never);
    expect(getAll.mock.calls.some((c) => String(c[1]).includes('DocumentLines'))).toBe(true);
    expect(set.facts.map((f) => f.item_group)).toEqual(['Medicamentos', 'Servicios', 'Medicamentos']);
    const model = effectiveModel(built.definition.model!, base.allowedColumns);
    const r = aggregate(model, set.facts, { groupBy: ['product'], measures: [{ key: 'units', agg: 'sum' }, { key: 'documents', agg: 'count' }], filters: [], dateRange: null, limit: 10 });
    expect(r.rows[0]).toEqual({ keys: ['A1 · Ampolla'], values: [9, 2] });
  });

  it('a viewer outside the companies reads nothing', async () => {
    const { built, getAll } = make();
    const set = await built.definition.loadFacts!({ ...viewer, companyIds: [5] }, { window: { from: '2026-06-01', to: '2026-12-10' }, lines: false }, baseCatalogEntry(entry, built), undefined as never);
    expect(set.facts).toEqual([]);
    expect(getAll).not.toHaveBeenCalled();
  });
});
