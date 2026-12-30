import { beforeEach, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ task: null as object | null, code: null as object | null, fields: [] as object[], fails: false, saved: 1, texts: [] as string[], steps: [] as { status: string; error?: string }[], calls: [] as string[], database: 'z_PRUEBAS_DEMO', busy: false }));
vi.mock('../mssqlPool', () => ({
  sql: { NVarChar: () => undefined },
  withMssqlPool: async (work: (pool: unknown) => unknown) => {
    if (db.fails) throw new Error("Invalid object name 'task_condition_option'.");
    const request = { input: () => request, query: async (text: string) => (db.texts.push(text), {
      recordset: text.includes('AS saved') ? [{ saved: db.saved }] : text.includes('draftBeforeTask') ? [db.task].filter(Boolean) : text.includes('sap_doc_num') ? [db.code].filter(Boolean) : text.includes('f.config_json, v.value_text') ? db.fields : [],
    }) };
    return work({ request: () => request });
  },
}));
vi.mock('../prisma', () => ({ prisma: { company: { findUnique: async () => ({
  id_company: 7, company: 'DEMO', sap_endpoints: [{ is_active: true, base_url: 'https://sap.example', client: db.database, username: 'u', password: 'p' }],
}) } } }));
vi.mock('../workflow-sap/executionLog', () => ({ startStep: async () => 1, finishStep: async (_id: number, r: { status: string; error?: string }) => void db.steps.push(r) }));
vi.mock('../sap/serviceLayer', () => ({ sapGet: async () => ({ value: [] }), sapLogout: async () => undefined }));
vi.mock('./sapCatalog', () => ({ loginLegalizationCompany: async () => (db.calls.push('login'), { companyDB: db.database }) }));
vi.mock('./sapDraft', () => ({ findDraft: async () => (db.calls.push('find'), { code: '0000000794', total: 10 }) }));
vi.mock('../invoices/creationGuards', () => {
  class InvoiceLockError extends Error {
    constructor(message: string, readonly busy: boolean) { super(message); }
  }
  return {
    InvoiceLockError,
    withInvoiceCreationLock: async ([key]: { name: string; busyMessage: string }[], work: () => Promise<unknown>) => {
      db.calls.push(key.name);
      if (db.busy) throw new InvoiceLockError(key.busyMessage, true);
      return work();
    },
  };
});
vi.mock('../notificationEvents.js', () => ({ fireAndForgetNotification: () => undefined, notifyActivityAssigned: async () => undefined }));
vi.mock('../workflow/fireConditionalTasks', () => ({ fireConditionalTasksForRequest: async () => [] }));

import { cleanRows, createDraftAfterSuppliers, createLegalizationDraft, legalizationTaskBlock, saveRows, type Legalization } from './draftService';

const columns = ['NIT', 'Concepto', 'Valor'].map((label, i) => ({ key: `c${i}`, label, type: 'text' }));
const table = { id: 1, field_label: 'Tabla Legalizaciones', field_type: 'table', config_json: JSON.stringify({ columns, filledAtTask: 90, draftBeforeTask: 249 }), value_text: null, id_company: 7, status_req: 1 };

beforeEach(() => {
  Object.assign(db, { task: { id_request_general: 5, is_admin: 0 }, code: null, fields: [table], fails: false, saved: 1, texts: [], steps: [], calls: [], database: 'z_PRUEBAS_DEMO', busy: false });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

it('accounting does not finish without the draft in SAP', async () => {
  expect(await legalizationTaskBlock(1, 'u')).toContain('todavía no tiene borrador en SAP');
  db.code = { n: 794 };
  expect(await legalizationTaskBlock(1, 'u')).toBeNull();
});

it('does not stop an administrator, another kind of payment or another task', async () => {
  db.task = { id_request_general: 5, is_admin: 1 };
  expect(await legalizationTaskBlock(1, 'u')).toBeNull();
  db.task = { id_request_general: 5, is_admin: 0 };
  db.fields = [];
  expect(await legalizationTaskBlock(1, 'u')).toBeNull();
  db.fields = [table];
  db.task = null;
  expect(await legalizationTaskBlock(1, 'u')).toBeNull();
});

it('a failure of these checks never stops the other tasks', async () => {
  db.fails = true;
  expect(await legalizationTaskBlock(1, 'u')).toBeNull();
  await expect(createDraftAfterSuppliers(1)).resolves.toBeUndefined();
});

it('saves only the cells of the table', () => {
  const cells = [{ key: 'a', label: 'NIT', type: 'text' as const, required: false }, { key: 'b', label: 'Valor', type: 'money' as const, required: false }];
  expect(cleanRows([{ a: '1', b: 5, other: 'x' }, { a: '' }], cells)).toEqual([{ a: '1', b: 5 }]);
  expect(cleanRows('x', cells)).toBeNull();
  expect(cleanRows([null], cells)).toBeNull();
});

it('creates the draft inside the claim of its request', async () => {
  await createLegalizationDraft(5, 'server');
  expect(db.calls).toEqual(['login', 'legalization-draft:5', 'find']);
  expect(db.steps).toMatchObject([{ status: 'ok' }]);
});

it('does not touch SAP while another process creates the same draft', async () => {
  db.busy = true;
  await createLegalizationDraft(5, 'server');
  expect(db.calls).not.toContain('find');
  expect(db.steps).toMatchObject([{ status: 'error', error: expect.stringContaining('ya se está creando') }]);
});

it('outside production, does not even sign in to a database that is not a test one', async () => {
  db.database = 'DEMO';
  await createLegalizationDraft(5, 'server');
  expect(db.calls).toEqual([]);
  expect(db.steps).toMatchObject([{ status: 'error', error: expect.stringContaining('no apunta a una base de pruebas') }]);
});

it('checks the task and the draft in the statement that saves the rows of the agent', async () => {
  const legalization = { requestId: 5, fieldId: 1 } as Legalization;
  expect(await saveRows(legalization, [], { taskRequestId: 9, knownDraft: null })).toBe(true);
  expect(db.texts[0]).toMatch(/id_status NOT IN \(2, 3\)[\s\S]*sap_doc_num <> @d[\s\S]*UPDATE request_form_value/);
  db.saved = 0;
  expect(await saveRows(legalization, [], { taskRequestId: 9, knownDraft: null })).toBe(false);
});
