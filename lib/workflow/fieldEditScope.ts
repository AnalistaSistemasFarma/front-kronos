import sql from 'mssql';
import { orionInternalTaskSql } from '../orion/internalTasks';

/**
 * Who may edit a form field while the request is open (process_form_field.edit_scope, 2026-12-22):
 *  - 'anyone': whoever can open the request, once if the field routes tasks (behavior before this date);
 *  - 'reviewer': only an AI agent (through the MCP) or the person with an open task in the request.
 *    The field is never locked after an edit and, if it routes tasks, the open task moves
 *    to the right assignee at once (lib/workflow/rerouteConditionalTasks.ts).
 */
export type EditScope = 'anyone' | 'reviewer';

export const MSG_REVIEWER_ONLY = 'Solo quien tiene una tarea abierta en esta solicitud puede cambiar este campo.';

export function normalizeEditScope(value: unknown): EditScope {
  return value === 'reviewer' ? 'reviewer' : 'anyone';
}

/** Pure rule: what the screen may do with a field for the current user. */
export function fieldEditState(
  field: { editable: unknown; edit_scope: unknown; locked: unknown },
  hasOpenTask: boolean
): { editable: boolean; locked: boolean } {
  const editable = Boolean(field.editable);
  if (normalizeEditScope(field.edit_scope) === 'reviewer') return { editable: editable && hasOpenTask, locked: false };
  return { editable, locked: Boolean(field.locked) };
}

/** User id when the person has an open task of the flow in the request (signature tasks do not count). */
export async function reviewerOf(
  pool: import('mssql').ConnectionPool,
  requestId: number,
  email: string | null | undefined
): Promise<string | null> {
  if (!email) return null;
  const r = await pool
    .request()
    .input('id', sql.Int, requestId)
    .input('email', sql.NVarChar(255), email)
    .query<{ id: string }>(`
      SELECT TOP 1 u.id
      FROM [user] u
      INNER JOIN task_request_general trg ON trg.id_assigned = u.id
      INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
      WHERE LOWER(u.email) = LOWER(@email) AND u.isActive = 1
        AND trg.id_request_general = @id AND trg.id_status NOT IN (2, 3)
        AND NOT ${orionInternalTaskSql('trg', 'tpc')}`);
  return r.recordset[0]?.id ?? null;
}
