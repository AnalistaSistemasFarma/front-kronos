import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('mssql', () => ({ default: { ConnectionPool: class {} } }));

import { Prisma } from '../../../app/generated/prisma';
import { assertReadOnly, toParameterized } from '../cronosegSource';

describe('CronoSeg read-only source', () => {
  it('accepts a single SELECT or WITH statement', () => {
    expect(() => assertReadOnly('SELECT 1')).not.toThrow();
    expect(() => assertReadOnly('  WITH a AS (SELECT 1 AS x) SELECT x FROM a;')).not.toThrow();
  });

  it('rejects writes, batches and dangerous keywords', () => {
    expect(() => assertReadOnly('UPDATE dbo.crsExtra SET Minutos = 0')).toThrow();
    expect(() => assertReadOnly('SELECT 1; DELETE FROM dbo.crsExtra')).toThrow();
    expect(() => assertReadOnly('SELECT * INTO dbo.x FROM dbo.crsExtra')).toThrow();
    expect(() => assertReadOnly('SELECT 1 /* ; */ ; EXEC sp_who')).toThrow();
  });

  it('turns a Prisma template into @p placeholders', () => {
    const q = Prisma.sql`SELECT * FROM t WHERE a = ${1} AND b IN (${Prisma.join(['x', 'y'])})`;
    const { text, values } = toParameterized(q);
    expect(text).toBe('SELECT * FROM t WHERE a = @p0 AND b IN (@p1,@p2)');
    expect(values).toEqual([1, 'x', 'y']);
  });
});
