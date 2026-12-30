import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const pool = vi.hoisted(() => ({ query: vi.fn(async (_text: string) => ({ recordset: [] })) }));
vi.mock('../../mssqlPool', () => {
  const request = { input: () => request, query: pool.query };
  return { sql: { NVarChar: () => 'nvarchar', DateTime2: () => 'datetime2' }, withMssqlPool: async (fn: (p: unknown) => unknown) => fn({ request: () => request }) };
});

import { AvatarStoreUnavailableError, upsertAvatarConfig } from '../store';

const when = new Date('2026-12-30T17:00:00.123Z');
const save = (tx?: { $executeRawUnsafe: unknown }) => upsertAvatarConfig('agent', '48', '{}', null, 'owner@example.com', when, tx as never);

describe('upsertAvatarConfig', () => {
  beforeEach(() => pool.query.mockClear());

  it('with a transaction: same statement, positional parameters, and the pool is not used', async () => {
    const execute = vi.fn(async (..._args: unknown[]) => 1);
    await save({ $executeRawUnsafe: execute });
    expect(pool.query).not.toHaveBeenCalled();
    const [text, ...values] = execute.mock.calls[0];
    expect(values).toEqual(['agent', '48', '{}', null, 'owner@example.com', '2026-12-30T17:00:00.123']);
    await save();
    const statement = pool.query.mock.calls[0][0];
    expect(String(text).endsWith(statement)).toBe(true);
    // Every name that the statement uses is declared before it.
    const declared = String(text).slice(0, -statement.length);
    for (const name of new Set(statement.match(/(?<!@)@[a-z_]+/g))) expect(declared).toContain(`${name} `);
  });

  it('a missing table keeps its own error; the others pass through', async () => {
    const failing = (error: unknown) => save({ $executeRawUnsafe: vi.fn().mockRejectedValue(error) });
    await expect(failing({ code: 'P2010', meta: { code: '208' } })).rejects.toBeInstanceOf(AvatarStoreUnavailableError);
    await expect(failing(new Error('timeout'))).rejects.toThrow('timeout');
  });
});
