import sql from 'mssql';
import { ProcessBlockedError, toBlockView, type ProcessBlockView } from './processBlock';

/**
 * Reads the live block of a process. Fail-safe by design: if the table does not exist yet or the read fails, the
 * process counts as not blocked and the creation goes on as before.
 */

type Queryable = Pick<sql.ConnectionPool, 'request'>;

// Text dates with an explicit Z: the result does not depend on the driver's time zone setting.
const SQL_ACTIVE_BLOCKS = `
  IF OBJECT_ID(N'dbo.process_block', N'U') IS NOT NULL
    SELECT id_process_category, reason, CONVERT(varchar(23), ends_at, 126) + 'Z' AS ends_at
    FROM dbo.process_block
    WHERE cancelled_at IS NULL AND starts_at <= SYSUTCDATETIME() AND ends_at > SYSUTCDATETIME()
      AND (@id IS NULL OR id_process_category = @id)
    ORDER BY ends_at;`;

/** Live blocks by process id (all of them, or only the one asked for). */
export async function activeProcessBlocks(pool: Queryable, idProcess: number | null = null): Promise<Map<number, ProcessBlockView>> {
  const blocks = new Map<number, ProcessBlockView>();
  try {
    const r = await pool.request().input('id', sql.Int, idProcess).query<{ id_process_category: number; reason: string; ends_at: string }>(SQL_ACTIVE_BLOCKS);
    for (const row of r?.recordset ?? []) {
      if (row.reason && row.ends_at) blocks.set(Number(row.id_process_category), toBlockView(row.reason, row.ends_at));
    }
  } catch (error) {
    console.error('[process-block] could not read the blocks; creation continues', error instanceof Error ? error.message : error);
  }
  return blocks;
}

export async function activeProcessBlock(pool: Queryable, idProcess: number | string): Promise<ProcessBlockView | null> {
  const id = Number(idProcess);
  if (!Number.isInteger(id) || id <= 0) return null;
  return (await activeProcessBlocks(pool, id)).get(id) ?? null;
}

/** Throws ProcessBlockedError when a person cannot create requests in this process right now. */
export async function assertProcessNotBlocked(pool: Queryable, idProcess: number | string): Promise<void> {
  const block = await activeProcessBlock(pool, idProcess);
  if (block) throw new ProcessBlockedError(block);
}
