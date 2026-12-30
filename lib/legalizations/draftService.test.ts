import { beforeEach, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ task: null as object | null, code: null as object | null, fields: [] as object[], fails: false }));
vi.mock('../mssqlPool', () => ({
  sql: { NVarChar: () => undefined },
  withMssqlPool: async (work: (pool: unknown) => unknown) => {
    if (db.fails) throw new Error("Invalid object name 'task_condition_option'.");
    const request = { input: () => request, query: async (text: string) => ({
      recordset: text.includes('draftBeforeTask') ? [db.task].filter(Boolean) : text.includes('sap_doc_num') ? [db.code].filter(Boolean) : text.includes('f.config_json, v.value_text') ? db.fields : [],
    }) };
    return work({ request: () => request });
  },
}));
vi.mock('../prisma', () => ({ prisma: {} }));
vi.mock('../notificationEvents.js', () => ({ fireAndForgetNotification: () => undefined, notifyActivityAssigned: async () => undefined }));
vi.mock('../workflow/fireConditionalTasks', () => ({ fireConditionalTasksForRequest: async () => [] }));

import { cleanRows, createDraftAfterSuppliers, legalizationTaskBlock } from './draftService';

const columns = ['NIT', 'Concepto', 'Valor'].map((label, i) => ({ key: `c${i}`, label, type: 'text' }));
const table = { id: 1, field_label: 'Tabla Legalizaciones', field_type: 'table', config_json: JSON.stringify({ columns, filledAtTask: 90, draftBeforeTask: 249 }), value_text: null, id_company: 7, status_req: 1 };

beforeEach(() => {
  Object.assign(db, { task: { id_request_general: 5, is_admin: 0 }, code: null, fields: [table], fails: false });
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
