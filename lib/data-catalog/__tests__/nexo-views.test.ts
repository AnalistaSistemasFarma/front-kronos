import { describe, expect, it, vi } from 'vitest';
import { nexoCompanyKey, nexoViewQuery } from '../nexo-views';
import { buildCatalogSource, type CatalogNexoDeps } from '../source-factory';
import { checkSourceConfig } from '../validate';
import { baseCatalogEntry } from '../entry';
import type { CatalogSourceConfig } from '../types';
import { field } from './fixtures';

const VIEW = 'OLP_IND_VentasB1SLQuery';

function config(over: Partial<CatalogSourceConfig> = {}): CatalogSourceConfig {
  return {
    sourceId: 40, key: 'olp_sales_nexo', label: 'Ventas OLP (Nexo)', originType: 'nexo_view', connection: 'nexo_views', object: VIEW,
    dateColumn: 'Fecha', maxLookbackMonths: 24, maxFacts: 1000, maxRows: 200, summaryLabel: null, overrideCode: false, version: 1, active: true,
    fields: [
      field({ key: 'company', columnName: 'CompanyName', label: 'Empresa' }),
      field({ key: 'customer', columnName: 'Nombre', label: 'Cliente' }),
      field({ key: 'total', columnName: 'Total', label: 'Total', kind: 'measure', dataType: 'number', allowedAggs: ['sum'], defaultAgg: 'sum', filterable: false, groupable: false, format: 'money' }),
    ],
    rules: [{ id: 1, type: 'company', key: null, columnName: 'CompanyId', mapping: {} }],
    ...over,
  };
}

const KNOWN = ['CompanyId', 'CompanyName', 'Nombre', 'Total', 'Fecha'];

describe('Nexo GSS views (catalog origin nexo_view)', () => {
  it('maps SynerLink companies to Nexo GSS keys, ignoring accents and spaces', () => {
    expect(nexoCompanyKey('ONELATAMPHARMA')).toBe('ONELATAM');
    expect(nexoCompanyKey('Farmalógica')).toBe('FARMALOGICA');
    expect(nexoCompanyKey('Kelab Analítica')).toBe('KELAB');
    expect(nexoCompanyKey('ONELATAMONCO')).toBeNull();
  });

  it('asks only for the needed columns and a validated window, never the extra columns', () => {
    const q = new URLSearchParams(nexoViewQuery(['Nombre', 'CompanyName', 'Total', 'Total'], 'Fecha', { from: '2026-01-01', to: '2026-06-30' }, ['CompanyId', 'CompanyName']));
    expect(q.get('$select')).toBe('Nombre,Total');
    expect(q.get('$filter')).toBe("Fecha ge '2026-01-01' and Fecha le '2026-06-30'");
    expect(() => nexoViewQuery(['a b'], null, null)).toThrow();
    expect(() => nexoViewQuery(['A'], 'Fecha', { from: "2026-01-01' or 1 eq 1", to: '2026-01-02' })).toThrow();
    expect(nexoViewQuery(['Descripción'], null, null)).toBe('%24select=Descripci%C3%B3n');
  });

  it('validates the origin: only nexo_views, a B1SLQuery view and company rules', () => {
    expect(checkSourceConfig(config(), KNOWN).errors).toEqual([]);
    expect(checkSourceConfig(config({ connection: 'sap_sl_views' }), KNOWN).errors.join()).toMatch(/nexo_views/);
    expect(checkSourceConfig(config({ object: 'OUSR' }), KNOWN).errors.join()).toMatch(/B1SLQuery/);
    expect(checkSourceConfig(config({ rules: [{ id: 1, type: 'user_column', key: 'x', columnName: 'Nombre', mapping: {} }] }), KNOWN).errors.join()).toMatch(/empresa/);
    // A SQL view source can never point at the Nexo GSS connection.
    expect(checkSourceConfig(config({ originType: 'sql_view', object: 'dbo.v' }), KNOWN).errors.join()).toMatch(/conexión no permitida/);
  });

  it('reads each viewer company with a Nexo GSS key, skips 404 and passes the viewer e-mail', async () => {
    const readView = vi.fn<CatalogNexoDeps['readView']>(async (companyKey) => {
      if (companyKey === 'FARMALOGICA') return { status: 'not_found' };
      return { status: 'ok', rows: [{ Nombre: `Cliente ${companyKey}`, Total: 100, Fecha: '2026-11-02' }] };
    });
    const nexo: CatalogNexoDeps = {
      enabled: true,
      companies: async () => [
        { id: 1, name: 'FARMALOGICA' },
        { id: 3, name: 'ONELATAMPHARMA' },
        { id: 4, name: 'ONELATAMONCO' },
        { id: 9, name: 'KELAB' },
      ],
      readView,
    };
    const c = config();
    const built = buildCatalogSource(c, new Set(KNOWN.map((k) => k.toLowerCase())), { exec: vi.fn(), departmentsOf: async () => [], nexo, now: () => new Date('2026-12-14T12:00:00Z') });
    const entry = baseCatalogEntry({ id: 40, key: c.key, label: c.label, description: null, ownerArea: 'Comercial', companyScope: 'viewer', companyId: null, allowedColumns: [], excludedColumns: [], rowFilter: 'catalog', maxRows: 200, active: true }, built);
    const set = await built.definition.loadFacts!({ userId: 'u', email: 'neider@gsslatam.com', role: null, companyIds: [1, 3, 4] }, { window: { from: '2026-06-01', to: '2026-12-14' }, lines: false }, entry, undefined as never);
    // Kelab is not a company of the viewer; ONELATAMONCO has no Nexo GSS key; Farmalógica answered 404.
    expect(readView.mock.calls.map((call) => call[0])).toEqual(['FARMALOGICA', 'ONELATAM']);
    expect(readView.mock.calls[1][1]).toBe(VIEW);
    expect(readView.mock.calls[1][3]).toBe('neider@gsslatam.com');
    expect(new URLSearchParams(readView.mock.calls[1][2]).get('$select')).toBe('Nombre,Total,Fecha');
    expect(set.facts).toEqual([expect.objectContaining({ company: 'ONELATAMPHARMA', customer: 'Cliente ONELATAM', total: 100, date: '2026-11-02' })]);
    expect(set.companyId).toBe(3);
  });

  it('fails clearly when Nexo GSS is not configured', async () => {
    const c = config();
    const nexo: CatalogNexoDeps = { enabled: false, companies: async () => [], readView: vi.fn() };
    const built = buildCatalogSource(c, new Set(KNOWN.map((k) => k.toLowerCase())), { exec: vi.fn(), departmentsOf: async () => [], nexo });
    const entry = baseCatalogEntry({ id: 40, key: c.key, label: c.label, description: null, ownerArea: 'Comercial', companyScope: 'viewer', companyId: null, allowedColumns: [], excludedColumns: [], rowFilter: 'catalog', maxRows: 200, active: true }, built);
    await expect(built.definition.loadFacts!({ userId: 'u', email: 'x@y.co', role: null, companyIds: [3] }, { window: { from: '2026-06-01', to: '2026-12-14' }, lines: false }, entry, undefined as never)).rejects.toMatchObject({ status: 503 });
  });
});
