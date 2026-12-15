import { describe, expect, it, vi } from 'vitest';
import {
  CatalogAdminError,
  createCatalogSource,
  getSourceDetail,
  listSources,
  previewAsUser,
  saveAccess,
  saveFields,
  saveRules,
  sourceHistory,
  updateSettings,
  type CatalogAdminDeps,
} from '../admin';
import type { CatalogEntry } from '../../my-dashboards/types';
import { requestsConfig, VIEW_COLUMNS } from './fixtures';

const admin = { userId: 'u-nico', email: 'nicolas.rivera@gsslatam.com' };
const stranger = { userId: 'u-x', email: 'x@gsslatam.com' };

const entry: CatalogEntry = {
  id: 1,
  key: 'my_requests',
  label: 'Mis solicitudes',
  description: null,
  ownerArea: 'Tecnología',
  companyScope: 'viewer',
  companyId: null,
  allowedColumns: [],
  excludedColumns: [],
  rowFilter: 'catalog',
  maxRows: 200,
  active: true,
};

function deps(over: Partial<CatalogAdminDeps> = {}) {
  const rows = Array.from({ length: 30 }, (_, i) => ({ request_id: i + 1, subject: `S${i}`, process: 'Compras', company: 'GSS', status: 'Abierto', created_at: new Date('2026-12-01T10:00:00Z'), age_days: 3, status_req: 1, sla_value: null, sla_unit: null, sla_warn_pct: null, sla_pauses: null }));
  const d: CatalogAdminDeps = {
    canManage: vi.fn(async (email: string) => email === admin.email),
    connections: () => [{ key: 'kronos', label: 'SynerLink', available: true, readOnlyLogin: false }],
    listViews: vi.fn(async () => ['dbo.vw_dashboard_my_requests']),
    viewColumns: vi.fn(async () => VIEW_COLUMNS.map((name) => ({ name, typeName: name.endsWith('_at') ? 'datetime' : 'nvarchar', nullable: true }))),
    loadConfigs: vi.fn(async () => [requestsConfig()]),
    loadCatalog: vi.fn(async () => ({ catalog: new Map([['my_requests', entry]]), rules: [{ sourceId: 1, companyId: null, departmentId: null, subprocessId: null, userRole: null, userId: null }] })),
    codeSourceKeys: () => ['my_requests', 'olp_sales_summary'],
    createSource: vi.fn(async () => 7),
    suggestFields: vi.fn(() => []),
    updateSource: vi.fn(async () => undefined),
    replaceFields: vi.fn(async () => undefined),
    replaceRules: vi.fn(async () => undefined),
    listAccess: vi.fn(async () => []),
    replaceAccess: vi.fn(async () => undefined),
    listChanges: vi.fn(async () => []),
    logPreview: vi.fn(async () => undefined),
    invalidate: vi.fn(),
    viewerByEmail: vi.fn(async (email: string) => (email === 'ana@gsslatam.com' ? { userId: 'u-ana', email, role: 'user', companyIds: [8] } : null)),
    userFacts: vi.fn(async (v) => ({ userId: v.userId, role: v.role, companyIds: v.companyIds, departmentIds: [], subprocesses: [] })),
    runtime: { exec: vi.fn(async () => rows), departmentsOf: async () => [] },
    listValueMap: vi.fn(async () => []),
    saveValueMapRow: vi.fn(async () => 11),
    deleteValueMapRow: vi.fn(async () => undefined),
    sapCompanies: vi.fn(async () => [{ id: 1, name: 'FARMALOGICA S.A.' }]),
    ...over,
  };
  return d;
}

describe('admin permission (subprocess /process/data-catalog)', () => {
  it('every use case refuses a non-admin with 403 and writes nothing', async () => {
    const d = deps();
    const calls = [
      () => listSources(d, stranger),
      () => getSourceDetail(d, stranger, 1),
      () => createCatalogSource(d, stranger, {}),
      () => updateSettings(d, stranger, 1, { active: false }),
      () => saveFields(d, stranger, 1, []),
      () => saveRules(d, stranger, 1, []),
      () => saveAccess(d, stranger, 1, []),
      () => sourceHistory(d, stranger, 1),
      () => previewAsUser(d, stranger, 1, { email: 'ana@gsslatam.com' }),
    ];
    for (const call of calls) await expect(call()).rejects.toMatchObject({ status: 403 });
    expect(d.replaceFields).not.toHaveBeenCalled();
    expect(d.replaceAccess).not.toHaveBeenCalled();
    expect(d.updateSource).not.toHaveBeenCalled();
    expect(d.runtime.exec).not.toHaveBeenCalled();
  });
});

describe('admin changes: validated against the view, logged and effective at once', () => {
  it('saving fields invalidates the installed sources; an unknown column is rejected', async () => {
    const d = deps();
    await saveFields(d, admin, 1, requestsConfig().fields.map(({ id: _id, ...f }) => f));
    expect(d.replaceFields).toHaveBeenCalledTimes(1);
    expect(d.invalidate).toHaveBeenCalledTimes(1);
    const bad = [...requestsConfig().fields.map(({ id: _id, ...f }) => f), { ...requestsConfig().fields[1], id: undefined, key: 'evil', columnName: 'password_hash' }];
    await expect(saveFields(d, admin, 1, bad)).rejects.toBeInstanceOf(CatalogAdminError);
    const injected = [{ ...requestsConfig().fields[1], key: 'x', columnName: 'subject]; DROP TABLE t;--' }];
    await expect(saveFields(d, admin, 1, injected)).rejects.toMatchObject({ status: 400 });
    expect(d.replaceFields).toHaveBeenCalledTimes(1);
  });

  it('rules: a rule on a missing column is rejected; activation needs a valid config', async () => {
    const d = deps();
    await expect(saveRules(d, admin, 1, [{ type: 'user_column', key: 'owner', columnName: 'owner_id' }])).rejects.toMatchObject({ status: 400 });
    await saveRules(d, admin, 1, [{ type: 'company', columnName: 'id_company' }, { type: 'user_column', key: 'requester', columnName: 'requester_id' }]);
    expect(d.replaceRules).toHaveBeenCalledTimes(1);
    const broken = deps({ loadConfigs: vi.fn(async () => [requestsConfig({ rules: [], active: false })]) });
    await expect(updateSettings(broken, admin, 1, { active: true })).rejects.toMatchObject({ status: 400 });
    expect(broken.updateSource).not.toHaveBeenCalled();
  });

  it('override of a code source only when one exists; settings changes invalidate', async () => {
    const d = deps({ loadConfigs: vi.fn(async () => [requestsConfig({ key: 'new_source' })]) });
    await expect(updateSettings(d, admin, 1, { overrideCode: true })).rejects.toMatchObject({ status: 400 });
    const d2 = deps();
    await updateSettings(d2, admin, 1, { overrideCode: false, maxRows: 100 });
    expect(d2.updateSource).toHaveBeenCalledWith(1, 'my_requests', expect.anything(), { overrideCode: false, maxRows: 100 }, 'u-nico');
    expect(d2.invalidate).toHaveBeenCalled();
    await expect(updateSettings(d2, admin, 1, { sql: 'SELECT 1' })).rejects.toMatchObject({ status: 400 });
  });

  it('create: only allowlisted connections and an existing view', async () => {
    const d = deps();
    const body = { key: 'requests_history', label: 'Historial', ownerArea: 'Tecnología', connection: 'kronos', object: 'dbo.vw_dashboard_my_requests', dateColumn: 'created_at' };
    await expect(createCatalogSource(d, admin, body)).resolves.toEqual({ id: 7 });
    await expect(createCatalogSource(d, admin, { ...body, connection: 'sap_views_olp' })).rejects.toMatchObject({ status: 400 });
    await expect(createCatalogSource(d, admin, { ...body, object: 'dbo.vw;DROP' })).rejects.toMatchObject({ status: 400 });
    const missing = deps({ viewColumns: vi.fn(async () => []) });
    await expect(createCatalogSource(missing, admin, body)).rejects.toMatchObject({ status: 404 });
  });
});

describe('Ver como usuario X', () => {
  it('runs as that person, at most 20 rows, and is logged', async () => {
    const d = deps();
    const r = await previewAsUser(d, admin, 1, { email: 'ana@gsslatam.com' });
    expect(r.allowed).toBe(true);
    expect(r.rows.length).toBe(20);
    expect(r.columns.map((c) => c.key)).not.toContain('requester'); // sensitive, no grant
    expect(d.logPreview).toHaveBeenCalledWith(1, 'my_requests', 'u-nico', expect.objectContaining({ as: 'u-ana', allowed: true }));
    const text = (d.runtime.exec as ReturnType<typeof vi.fn>).mock.calls[0][1].text as string;
    expect(text).toContain('[requester_id] = @viewer_id');
  });

  it('a person without a matching access rule sees the no-access notice and no data', async () => {
    const d = deps({ loadCatalog: vi.fn(async () => ({ catalog: new Map([['my_requests', entry]]), rules: [{ sourceId: 1, companyId: 99, departmentId: null, subprocessId: null, userRole: null, userId: null }] })) });
    const r = await previewAsUser(d, admin, 1, { email: 'ana@gsslatam.com' });
    expect(r.allowed).toBe(false);
    expect(r.rows).toEqual([]);
    expect(d.runtime.exec).not.toHaveBeenCalled();
    await expect(previewAsUser(d, admin, 1, { email: 'nobody@gsslatam.com' })).rejects.toMatchObject({ status: 404 });
  });
});

describe('value maps (cost factor)', () => {
  it('only the admin edits them; rows are validated; every change reloads the catalog', async () => {
    const { getValueMap, saveValueMap, removeValueMapRow } = await import('../admin');
    const d = deps();
    await expect(saveValueMap(d, stranger, { mapKey: 'cost_factor', companyId: null, kind: 'account_prefix', sourceValue: '1405', targetValue: 'Materia prima' })).rejects.toMatchObject({ status: 403 });
    await expect(saveValueMap(d, admin, { mapKey: 'payroll', companyId: null, kind: 'account_prefix', sourceValue: '1405', targetValue: 'X' })).rejects.toMatchObject({ status: 400 });
    await expect(saveValueMap(d, admin, { mapKey: 'cost_factor', companyId: null, kind: 'account_prefix', sourceValue: "14' OR 1=1", targetValue: 'X' })).rejects.toMatchObject({ status: 400 });
    expect(await saveValueMap(d, admin, { mapKey: 'cost_factor', companyId: 1, kind: 'item_group', sourceValue: 'CAJA PLEGADIZAS', targetValue: 'Material de empaque' })).toEqual({ id: 11 });
    expect(d.saveValueMapRow).toHaveBeenCalledTimes(1);
    await removeValueMapRow(d, admin, 11);
    expect(d.invalidate).toHaveBeenCalledTimes(2);
    expect((await getValueMap(d, admin, 'cost_factor')).map.targets).toContain('Materia prima');
  });
});
