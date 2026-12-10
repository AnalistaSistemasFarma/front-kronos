import { describe, expect, it, vi } from 'vitest';
import { parseViewMetadata, sapViewPath } from '../sap-views';
import { buildCatalogSource, type CatalogSapDeps } from '../source-factory';
import { checkSourceConfig } from '../validate';
import { baseCatalogEntry } from '../entry';
import type { CatalogSourceConfig } from '../types';
import { field } from './fixtures';

const XML = `<?xml version="1.0"?><edmx:Edmx><edmx:DataServices><Schema Namespace="SAPB1">
  <EntityType Name="Farma_SolicitudB1SLQuery"><Key><PropertyRef Name="id__"/></Key>
    <Property Name="DocEntry" Nullable="false" Type="Edm.Int32"/>
    <Property MaxLength="200" Name="CardName" Nullable="true" Type="Edm.String"/>
    <Property Name="CreateDateSolicitud" Nullable="true" Type="Edm.Date"/>
    <Property Name="# Factura" Nullable="true" Type="Edm.Int32"/>
    <Property Name="Valor" Type="Edm.Double"/>
    <Property Name="id__" Nullable="false" Type="Edm.Int32"/>
  </EntityType>
  <EntityType Name="Otra"><Property Name="A" Type="Edm.String"/></EntityType>
</Schema></edmx:DataServices></edmx:Edmx>`;

describe('SAP views exposed to the Service Layer', () => {
  it('reads the columns of every view from view.svc/$metadata (invalid names and id__ skipped)', () => {
    const m = parseViewMetadata(XML);
    expect([...m.keys()]).toEqual(['Farma_SolicitudB1SLQuery', 'Otra']);
    expect(m.get('Farma_SolicitudB1SLQuery')).toEqual([
      { name: 'DocEntry', typeName: 'int' },
      { name: 'CardName', typeName: 'nvarchar' },
      { name: 'CreateDateSolicitud', typeName: 'date' },
      { name: 'Valor', typeName: 'decimal' },
    ]);
  });
  it('paths: only the needed columns, a validated window, never user text', () => {
    expect(sapViewPath('Farma_SolicitudB1SLQuery', ['CardName', 'CompanyName', 'Valor'], 'CreateDateSolicitud', { from: '2026-01-01', to: '2026-06-30' })).toBe(
      "view.svc/Farma_SolicitudB1SLQuery?$select=CardName,Valor&$filter=CreateDateSolicitud ge '2026-01-01' and CreateDateSolicitud le '2026-06-30'"
    );
    expect(() => sapViewPath("X'; DROP", [], null, null)).toThrow();
    expect(() => sapViewPath('V', ['a b'], null, null)).toThrow();
    expect(() => sapViewPath('V', ['A'], 'Fecha', { from: "2026-01-01' or 1 eq 1", to: '2026-01-02' })).toThrow();
  });

  it('a catalog source over a view reads only the viewer companies that have the view, one after another', async () => {
    const config: CatalogSourceConfig = {
      sourceId: 30, key: 'sap_requests_view', label: 'Solicitudes (vista)', originType: 'sap_view', connection: 'sap_sl_views', object: 'Farma_SolicitudB1SLQuery',
      dateColumn: 'CreateDateSolicitud', maxLookbackMonths: 24, maxFacts: 1000, maxRows: 200, summaryLabel: null, overrideCode: false, version: 1, active: true,
      fields: [
        field({ key: 'company', columnName: 'CompanyName', label: 'Empresa' }),
        field({ key: 'supplier', columnName: 'CardName', label: 'Proveedor' }),
        field({ key: 'amount', columnName: 'Valor', label: 'Valor', kind: 'measure', dataType: 'number', allowedAggs: ['sum'], defaultAgg: 'sum', filterable: false, groupable: false, format: 'money' }),
      ],
      rules: [{ id: 1, type: 'company', key: null, columnName: 'CompanyId', mapping: {} }],
    };
    const known = ['CompanyId', 'CompanyName', 'DocEntry', 'CardName', 'CreateDateSolicitud', 'Valor'];
    expect(checkSourceConfig(config, known).errors).toEqual([]);
    expect(checkSourceConfig({ ...config, connection: 'sap_sl' }, known).errors.join()).toMatch(/sap_sl_views/);
    expect(checkSourceConfig({ ...config, rules: [{ id: 1, type: 'user_column', key: 'x', columnName: 'CardName', mapping: {} }] }, known).errors.join()).toMatch(/empresa/);
    const getAll = vi.fn(async (companyId: number, path: string) => {
      if (path.startsWith('SQLViews')) return companyId === 3 ? [{ Name: 'Otra' }] : [{ Name: 'Farma_SolicitudB1SLQuery' }];
      return [{ CardName: `P${companyId}`, Valor: 10, CreateDateSolicitud: '2026-11-02' }];
    });
    const sap: CatalogSapDeps = { enabled: true, companies: async () => [{ id: 1, name: 'FARMA' }, { id: 3, name: 'OLP' }, { id: 9, name: 'KELAB' }], getAll: getAll as unknown as CatalogSapDeps['getAll'] };
    const built = buildCatalogSource(config, new Set(known.map((c) => c.toLowerCase())), { exec: vi.fn(), departmentsOf: async () => [], sap, now: () => new Date('2026-12-10T12:00:00Z') });
    const entry = baseCatalogEntry({ id: 30, key: config.key, label: config.label, description: null, ownerArea: 'Compras', companyScope: 'viewer', companyId: null, allowedColumns: [], excludedColumns: [], rowFilter: 'catalog', maxRows: 200, active: true }, built);
    const set = await built.definition.loadFacts!({ userId: 'u', email: 'x', role: 'admin', companyIds: [1, 3] }, { window: { from: '2026-06-01', to: '2026-12-10' }, lines: false }, entry, undefined as never);
    expect(set.facts).toEqual([{ company: 'FARMA', supplier: 'P1', amount: 10, date: '2026-11-02', month: '2026-11', year: '2026', month_of_year: 'Nov' }].map(({ year: _y, month_of_year: _m, ...f }) => expect.objectContaining(f)));
    const viewCalls = getAll.mock.calls.filter((c) => String(c[1]).startsWith('view.svc/'));
    expect(viewCalls.map((c) => c[0])).toEqual([1]);
    expect(String(viewCalls[0][1])).toContain("$select=CardName,Valor,CreateDateSolicitud");
  });
});
