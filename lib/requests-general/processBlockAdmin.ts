import 'server-only';
import { sql, withMssqlPool } from '../mssqlPool';
import { formatBlockDate, type ProcessBlockInput } from './processBlock';

/**
 * Administration of the temporary blocks: create, edit and remove. Each change and its line in
 * process_category_change_log (who, when, what) are written in the same transaction.
 */

export interface ProcessBlockRow {
  idProcess: number;
  reason: string;
  startsAt: string;
  endsAt: string;
  active: boolean;
  createdBy: string;
  updatedBy: string | null;
}

export class ProcessBlockAdminError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** Current and scheduled blocks. Empty when the table does not exist yet. */
export async function listProcessBlocks(idProcess: number | null = null): Promise<ProcessBlockRow[]> {
  return withMssqlPool(async (pool) => {
    const r = await pool.request().input('id', sql.Int, idProcess).query<Omit<ProcessBlockRow, 'active'> & { active: number }>(`
      IF OBJECT_ID(N'dbo.process_block', N'U') IS NOT NULL
        SELECT id_process_category AS idProcess, reason,
               CONVERT(varchar(23), starts_at, 126) + 'Z' AS startsAt, CONVERT(varchar(23), ends_at, 126) + 'Z' AS endsAt,
               CASE WHEN starts_at <= SYSUTCDATETIME() THEN 1 ELSE 0 END AS active, created_by AS createdBy, updated_by AS updatedBy
        FROM dbo.process_block
        WHERE cancelled_at IS NULL AND ends_at > SYSUTCDATETIME() AND (@id IS NULL OR id_process_category = @id)
        ORDER BY ends_at;`);
    return (r.recordset ?? []).map((x) => ({ ...x, active: Boolean(x.active) }));
  });
}

async function inTransaction<T>(work: (request: () => sql.Request) => Promise<T>): Promise<T> {
  return withMssqlPool(async (pool) => {
    const installed = await pool.request().query<{ ok: number | null }>("SELECT OBJECT_ID(N'dbo.process_block', N'U') AS ok");
    if (!installed.recordset[0]?.ok) throw new ProcessBlockAdminError('El bloqueo temporal todavía no está instalado en este ambiente.', 503);
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const result = await work(() => new sql.Request(tx));
      await tx.commit();
      return result;
    } catch (error) {
      await tx.rollback().catch(() => undefined);
      throw error;
    }
  });
}

const LIVE = 'id_process_category = @id AND cancelled_at IS NULL AND ends_at > SYSUTCDATETIME()';
const LOG = 'INSERT INTO dbo.process_category_change_log (id_process_category, actor_email, action, detail) VALUES (@id, @actor, @action, @detail);';

function logRequest(request: sql.Request, idProcess: number, actor: string, action: string, detail: string) {
  return request
    .input('id', sql.Int, idProcess)
    .input('actor', sql.NVarChar(255), actor.slice(0, 255))
    .input('action', sql.NVarChar(60), action)
    .input('detail', sql.NVarChar(2000), detail.slice(0, 2000))
    .query(LOG);
}

/** Blocks the processes, or edits the block they already have. All or nothing. */
export async function saveProcessBlocks(input: ProcessBlockInput, actor: string): Promise<{ created: number; updated: number }> {
  return inTransaction(async (request) => {
    let created = 0;
    let updated = 0;
    for (const id of input.processIds) {
      const proc = await request().input('id', sql.Int, id).query<{ active: number | null }>('SELECT active FROM dbo.process_category WHERE id = @id');
      if (!proc.recordset[0]) throw new ProcessBlockAdminError(`El proceso ${id} no existe.`, 404);
      if (Number(proc.recordset[0].active) !== 1) throw new ProcessBlockAdminError(`El proceso ${id} está inactivo: solo se bloquean procesos activos.`, 409);
      const current = await request().input('id', sql.Int, id).query<{ id: number; reason: string; ends_at: string }>(
        `SELECT TOP 1 id, reason, CONVERT(varchar(23), ends_at, 126) + 'Z' AS ends_at FROM dbo.process_block WITH (UPDLOCK, HOLDLOCK) WHERE ${LIVE} ORDER BY id DESC`
      );
      const before = current.recordset[0];
      const write = request()
        .input('id', sql.Int, id)
        .input('reason', sql.NVarChar(300), input.reason)
        .input('starts', sql.VarChar(23), input.startsAt ? input.startsAt.toISOString().slice(0, 23) : null)
        .input('ends', sql.VarChar(23), input.endsAt.toISOString().slice(0, 23))
        .input('actor', sql.NVarChar(255), actor.slice(0, 255));
      if (before) {
        // "From now" keeps the original start of a block that is already running.
        await write.input('block', sql.Int, before.id).query(`
          UPDATE dbo.process_block
          SET reason = @reason, ends_at = CONVERT(datetime2(3), @ends, 126),
              starts_at = CASE WHEN @starts IS NOT NULL THEN CONVERT(datetime2(3), @starts, 126)
                               WHEN starts_at > SYSUTCDATETIME() THEN SYSUTCDATETIME() ELSE starts_at END,
              updated_by = @actor, updated_at = SYSUTCDATETIME()
          WHERE id = @block;`);
        updated++;
      } else {
        await write.query(`
          INSERT INTO dbo.process_block (id_process_category, reason, starts_at, ends_at, created_by)
          VALUES (@id, @reason, ISNULL(CONVERT(datetime2(3), @starts, 126), SYSUTCDATETIME()), CONVERT(datetime2(3), @ends, 126), @actor);`);
        created++;
      }
      const from = input.startsAt ? `Desde el ${formatBlockDate(input.startsAt)}` : before ? 'Vigente' : 'Desde este momento';
      const previous = before ? ` Antes: hasta el ${formatBlockDate(before.ends_at)}; motivo: ${before.reason}` : '';
      await logRequest(request(), id, actor, before ? 'cambio de bloqueo' : 'bloqueo temporal', `${from} hasta el ${formatBlockDate(input.endsAt).replace(/\.$/, '')}. Motivo: ${input.reason}${previous}`);
    }
    return { created, updated };
  });
}

/** Removes the live (or scheduled) block before its end date. */
export async function removeProcessBlocks(processIds: number[], actor: string): Promise<{ removed: number }> {
  return inTransaction(async (request) => {
    let removed = 0;
    for (const id of processIds) {
      const r = await request().input('id', sql.Int, id).input('actor', sql.NVarChar(255), actor.slice(0, 255)).query<{ reason: string; ends_at: string }>(`
        DECLARE @gone TABLE (reason nvarchar(300), ends_at datetime2(3));
        UPDATE dbo.process_block SET cancelled_by = @actor, cancelled_at = SYSUTCDATETIME()
        OUTPUT INSERTED.reason, INSERTED.ends_at INTO @gone
        WHERE ${LIVE};
        SELECT reason, CONVERT(varchar(23), ends_at, 126) + 'Z' AS ends_at FROM @gone;`);
      const gone = r.recordset[0];
      if (!gone) continue;
      removed++;
      await logRequest(request(), id, actor, 'desbloqueo anticipado', `Terminaba el ${formatBlockDate(gone.ends_at).replace(/\.$/, '')}. Motivo del bloqueo: ${gone.reason}`);
    }
    return { removed };
  });
}
