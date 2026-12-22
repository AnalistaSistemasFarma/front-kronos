import 'server-only';
import sql from 'mssql';
import type { AgentStepState } from '../requests-general/flowProgress';
import { dispatchLabel } from './message';

/**
 * Notice state of the open agent tasks of several requests, by task instance. Empty when the
 * module is off or its tables do not exist: the flow never fails because of it.
 */
export async function loadAgentStepStates(
  pool: sql.ConnectionPool,
  requestIds: number[]
): Promise<Map<number, AgentStepState>> {
  const out = new Map<number, AgentStepState>();
  if (requestIds.length === 0) return out;
  try {
    const rq = pool.request();
    const list = requestIds
      .map((id, i) => {
        rq.input(`r${i}`, sql.Int, id);
        return `@r${i}`;
      })
      .join(', ');
    const r = await rq.query<{
      id_task_request: number;
      status: string;
      reason: string | null;
      quota_reset_at: Date | null;
      resume_at: Date | null;
    }>(`
      SELECT d.id_task_request, d.status, d.reason, d.quota_reset_at, d.resume_at
      FROM dbo.agent_task_dispatch d
      INNER JOIN dbo.agent_task_dispatch_setting s ON s.id_setting = 1 AND s.enabled = 1
      WHERE d.closed_at IS NULL AND d.id_request_general IN (${list})`);
    for (const row of r.recordset) {
      const state = dispatchLabel(row.status, row.reason, row.quota_reset_at ? row.resume_at : null);
      if (state) out.set(row.id_task_request, state);
    }
  } catch (error) {
    if ((error as { number?: number } | null)?.number !== 208) console.error('[agent-dispatch] step states:', error);
  }
  return out;
}
