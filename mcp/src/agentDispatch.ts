/**
 * MCP side of the agent task dispatch (tables agent_task_dispatch*, lib/agent-dispatch in the app).
 *
 * - An agent enrolled in the automatic dispatch prepares; people decide. With its key it can only
 *   close tasks assigned to its own user, as its own user, and never an approval or a signature.
 * - Closing the task closes its dispatch in the same transaction, so a later return of the same
 *   task counts as a new activation.
 *
 * Without the tables (or for an agent that is not enrolled) nothing changes.
 */
import { Prisma } from './db.js';
import type { TxClient } from './write.js';

export async function assertAgentMayResolve(
  tx: TxClient,
  agentCode: string | undefined,
  taskRequestId: number,
  executorUserId: string | undefined
): Promise<void> {
  if (!agentCode) return;
  const rows = await tx.$queryRaw<{ id_user: string; id_assigned: string | null; human_only: number }[]>(Prisma.sql`
    IF OBJECT_ID(N'dbo.agent_task_dispatch_agent', N'U') IS NOT NULL
      SELECT da.id_user, t.id_assigned,
        CASE WHEN tpc.is_authorization = 1 OR tpc.task_kind = N'authorization'
                  OR CHARINDEX(N'[orionFile:', ISNULL(t.resolution, N'')) > 0
                  OR CHARINDEX(N'[orionAuth]', ISNULL(t.resolution, N'')) > 0
                  OR CHARINDEX(N'[orionReview]', ISNULL(t.resolution, N'')) > 0
             THEN 1 ELSE 0 END AS human_only
      FROM dbo.agent_task_dispatch_agent da
      INNER JOIN dbo.agent a ON a.id_agent = da.id_agent AND LOWER(a.code) = ${agentCode.toLowerCase()}
      INNER JOIN dbo.task_request_general t ON t.id = ${taskRequestId}
      LEFT JOIN dbo.task_process_category tpc ON tpc.id = t.id_task
      WHERE da.enabled = 1
    ELSE
      SELECT TOP 0 CAST(NULL AS NVARCHAR(450)) AS id_user, CAST(NULL AS NVARCHAR(450)) AS id_assigned, 0 AS human_only
  `);
  const row = rows?.[0];
  if (!row) return;
  if (Number(row.human_only) === 1) {
    throw new Error('esta tarea es una aprobación o una firma: la debe resolver una persona, no el asistente');
  }
  if (row.id_assigned !== row.id_user || (executorUserId?.trim() && executorUserId.trim() !== row.id_user)) {
    throw new Error('el asistente solo puede resolver tareas asignadas a su propio usuario');
  }
}

export async function completeDispatch(tx: TxClient, taskRequestId: number): Promise<void> {
  await tx.$executeRaw(Prisma.sql`
    IF OBJECT_ID(N'dbo.agent_task_dispatch', N'U') IS NOT NULL
      UPDATE dbo.agent_task_dispatch
      SET status = N'completed', closed_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME()
      WHERE id_task_request = ${taskRequestId} AND closed_at IS NULL
  `);
}
