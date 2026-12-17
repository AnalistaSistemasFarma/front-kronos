import { describe, it, expect, vi } from 'vitest';
import realSql from 'mssql';
import type { ConnectionPool } from 'mssql';

// The real mssql types are used so the declared parameter type can be asserted.
vi.mock('../../mssqlPool', () => ({ sql: realSql }));

import {
  CATEGORY_MEMBERS_BY_NAMES_SQL,
  TASKS_BY_REQUEST_IDS_SQL,
  queryCategoryMembersByNames,
  queryTasksByRequestIds,
} from '../viewTasksBulkQuery';
import {
  VIEW_TASKS_REQUEST_TIMEOUT_MS,
  normalizeCategoryNames,
  uniquePositiveIds,
} from '../viewTasksQuery';

// Regression for SQL Server error 8003 ("too many parameters", limit 2100): the process
// analytics dashboard sent one parameter per request id (2.372-2.656 ids for half-year,
// year and all periods). Lists now travel as ONE NVARCHAR(MAX) JSON parameter.

const SQL_SERVER_MAX_PARAMETERS = 2100;

interface RecordedInput {
  name: string;
  type: unknown;
  value: unknown;
}

function fakePool(recordset: Record<string, unknown>[] = []) {
  const inputs: RecordedInput[] = [];
  const queries: string[] = [];
  const request = {
    input(name: string, type: unknown, value?: unknown) {
      inputs.push({ name, type, value });
      return request;
    },
    async query(text: string) {
      queries.push(text);
      return { recordset };
    },
  };
  const pool = { request: vi.fn(() => request) } as unknown as ConnectionPool;
  return { pool, inputs, queries };
}

function range(count: number, start = 1): number[] {
  return Array.from({ length: count }, (_, i) => start + i);
}

describe('uniquePositiveIds', () => {
  it('drops duplicates, zero, negatives and non-finite values', () => {
    expect(uniquePositiveIds([3, 3, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, 7])).toEqual([3, 7]);
  });
});

describe('normalizeCategoryNames', () => {
  it('collapses line breaks, trims and removes empty or repeated names', () => {
    expect(normalizeCategoryNames([' Domestic\r\nPurchasing ', 'Domestic Purchasing', '', '  '])).toEqual([
      'Domestic Purchasing',
    ]);
  });
});

describe('queryTasksByRequestIds', () => {
  it('returns [] without touching the database when there are no valid ids', async () => {
    const { pool } = fakePool();
    await expect(queryTasksByRequestIds(pool, [0, -5])).resolves.toEqual([]);
    expect(pool.request).not.toHaveBeenCalled();
  });

  it('sends more than 2100 ids as a single JSON parameter', async () => {
    const ids = range(2656, 1000);
    const { pool, inputs, queries } = fakePool();

    await queryTasksByRequestIds(pool, [...ids, ...ids.slice(0, 50)]);

    expect(pool.request).toHaveBeenCalledTimes(1);
    expect(inputs).toHaveLength(1);
    expect(inputs.length).toBeLessThan(SQL_SERVER_MAX_PARAMETERS);
    expect(inputs[0].name).toBe('ids');
    expect(JSON.parse(String(inputs[0].value))).toEqual(ids);
    const declared = inputs[0].type as { type: unknown; length: number };
    expect(declared.type).toBe(realSql.NVarChar);
    expect(declared.length).toBe(realSql.MAX);
    expect(queries[0]).toBe(TASKS_BY_REQUEST_IDS_SQL);
  });

  it('handles 10.000 ids with the same single parameter', async () => {
    const { inputs, pool } = fakePool();
    await queryTasksByRequestIds(pool, range(10_000));
    expect(inputs).toHaveLength(1);
    expect(JSON.parse(String(inputs[0].value))).toHaveLength(10_000);
  });

  it('normalizes the returned rows (request id and task status)', async () => {
    const { pool } = fakePool([
      { ID_Solicitud: 42, id_tarea: 1, estado_tarea: 'completada' }, // english-check-ignore: legacy view column names
    ]);
    const rows = await queryTasksByRequestIds(pool, [42]);
    expect(rows).toHaveLength(1);
    expect(rows[0].id_solicitud).toBe(42);
  });
});

describe('queryCategoryMembersByNames', () => {
  it('returns {} without touching the database when there are no names', async () => {
    const { pool } = fakePool();
    await expect(queryCategoryMembersByNames(pool, ['', '  '])).resolves.toEqual({});
    expect(pool.request).not.toHaveBeenCalled();
  });

  it('sends more than 2100 names as a single JSON parameter', async () => {
    const names = range(2500).map((n) => `Category ${n}`);
    const { pool, inputs, queries } = fakePool();

    await queryCategoryMembersByNames(pool, names);

    expect(inputs).toHaveLength(1);
    expect(inputs[0].name).toBe('names');
    expect(JSON.parse(String(inputs[0].value))).toEqual(names);
    expect(queries[0]).toBe(CATEGORY_MEMBERS_BY_NAMES_SQL);
  });

  it('keeps names with quotes and brackets intact inside the JSON payload', async () => {
    const tricky = [`O'Brien "A" [x]`, 'Sales\\North'];
    const { pool, inputs } = fakePool();
    await queryCategoryMembersByNames(pool, tricky);
    expect(JSON.parse(String(inputs[0].value))).toEqual(tricky);
  });

  it('groups members per category without duplicates', async () => {
    const { pool } = fakePool([
      { category: 'Purchasing', member: 'Ana ' },
      { category: 'Purchasing', member: 'Ana' },
      { category: 'Purchasing', member: 'Luis' },
      { category: 'Sales', member: '' },
    ]);
    await expect(queryCategoryMembersByNames(pool, ['Purchasing', 'Sales'])).resolves.toEqual({
      Purchasing: ['Ana', 'Luis'],
    });
  });
});

describe('SQL text', () => {
  it('expands the lists with OPENJSON and keeps no per-item parameters', () => {
    expect(TASKS_BY_REQUEST_IDS_SQL).toContain('OPENJSON(@ids)');
    expect(CATEGORY_MEMBERS_BY_NAMES_SQL).toContain('OPENJSON(@names)');
    expect(TASKS_BY_REQUEST_IDS_SQL).not.toMatch(/@sid\d/);
    expect(CATEGORY_MEMBERS_BY_NAMES_SQL).not.toMatch(/@cat\d/);
  });
});

describe('VIEW_TASKS_REQUEST_TIMEOUT_MS', () => {
  it('allows long periods to run for about a minute', () => {
    expect(VIEW_TASKS_REQUEST_TIMEOUT_MS).toBe(60_000);
  });
});
