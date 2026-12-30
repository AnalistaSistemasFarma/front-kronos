import { expect, it, vi } from 'vitest';

vi.mock('../mssqlPool', () => ({ sql: {}, withMssqlPool: async () => { throw new Error("Invalid object name 'task_condition_option'."); } }));
vi.mock('../prisma', () => ({ prisma: {} }));
vi.mock('../workflow/fireConditionalTasks', () => ({ fireConditionalTasksForRequest: async () => [] }));

import { cleanRows, createDraftAfterSuppliers, pendingSuppliersBlock } from './draftService';

it('a failure of the supplier check never stops the other tasks', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  expect(await pendingSuppliersBlock(1)).toBeNull();
  await expect(createDraftAfterSuppliers(1)).resolves.toBeUndefined();
});

it('saves only the cells of the table', () => {
  const columns = [{ key: 'a', label: 'NIT', type: 'text' as const, required: false }, { key: 'b', label: 'Valor', type: 'money' as const, required: false }];
  expect(cleanRows([{ a: '1', b: 5, other: 'x' }, { a: '' }], columns)).toEqual([{ a: '1', b: 5 }]);
  expect(cleanRows('x', columns)).toBeNull();
  expect(cleanRows([null], columns)).toBeNull();
});
