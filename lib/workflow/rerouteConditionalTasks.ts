import sql from 'mssql';
import { orionInternalTaskSql } from '../orion/internalTasks';
import { dedupeAssigneeRows, delegatedAssigneeApply, effectiveAssigneeSql } from '../requests-general/reassignmentDelegation';
import { optionAssignees, requestOptionIds } from './optionRules';

/**
 * Live rerouting (2026-12-22): when a field with edit_scope 'reviewer' changes, an open sequential
 * task whose condition is no longer met moves to its twin: the task of the same step
 * (same display_order) whose condition is met now. Example: "Cuantía" from Mayor to Mínima moves
 * the open review from one lawyer to the other.
 *
 * The task instance is moved, not cancelled: a cancelled authorization reads as "Rechazada".
 * Without a twin, or when the twin was already done, nothing changes and the flow goes on as before.
 *
 * mcp/src/reroute.ts replicates planReroute because the MCP is a separate package: keep both in sync.
 */

export interface RouteTemplate {
  id_task: number;
  display_order: number | null;
}
export interface RouteCondition {
  id_task: number;
  id_option: number;
  id_form_field: number;
}
export interface RouteInstance {
  id: number;
  id_task: number;
  id_status: number;
}
export interface RouteMove {
  fromTask: number;
  toTask: number;
  instanceIds: number[];
}

const CLOSED = new Set([2, 3]);

/** Pure rule: which open instances move and to which template. */
export function planReroute(p: {
  templates: RouteTemplate[];
  conditions: RouteCondition[];
  selectedOptions: number[];
  changedFields: number[];
  instances: RouteInstance[];
}): RouteMove[] {
  const selected = new Set(p.selectedOptions.map(Number));
  const changed = new Set(p.changedFields.map(Number));
  const conditionsOf = (idTask: number) => p.conditions.filter((c) => c.id_task === idTask);
  const isMet = (idTask: number) => conditionsOf(idTask).some((c) => selected.has(Number(c.id_option)));
  const order = (t: RouteTemplate) => t.display_order ?? 0;

  const moves: RouteMove[] = [];
  for (const from of p.templates) {
    const open = p.instances.filter((i) => i.id_task === from.id_task && !CLOSED.has(i.id_status));
    const routedByChange = conditionsOf(from.id_task).some((c) => changed.has(Number(c.id_form_field)));
    if (!open.length || !routedByChange || isMet(from.id_task)) continue;
    const twin = p.templates
      .filter((t) => t.id_task !== from.id_task && order(t) === order(from) && conditionsOf(t.id_task).length > 0 && isMet(t.id_task))
      .sort((a, b) => a.id_task - b.id_task)[0];
    if (!twin) continue;
    // Open or approved twin: the step is already covered.
    if (p.instances.some((i) => i.id_task === twin.id_task && i.id_status !== 3)) continue;
    moves.push({ fromTask: from.id_task, toTask: twin.id_task, instanceIds: open.map((i) => i.id) });
  }
  return moves;
}

export interface ReroutedTask {
  taskId: number;
  taskName: string;
  from: string | null;
  to: string | null;
  userId: string | null;
}

/** Applies the plan inside the caller transaction. The caller notifies after the commit. */
export async function rerouteConditionalTasks(
  tx: import('mssql').Transaction,
  { requestId, changedFields }: { requestId: number; changedFields: number[] }
): Promise<ReroutedTask[]> {
  if (!changedFields.length) return [];
  const request = () => new sql.Request(tx);

  const templates = (
    await request().input('r', sql.Int, requestId).query<RouteTemplate & { task: string; is_authorization: boolean | null }>(`
      SELECT tpc.id AS id_task, tpc.task, tpc.display_order, tpc.is_authorization
      FROM task_process_category tpc
      INNER JOIN process_category_request_general pcrg ON pcrg.id_process_category = tpc.id_process_category
      WHERE pcrg.id_request_general = @r AND tpc.active = 1 AND tpc.is_sequential = 1
        AND tpc.task_kind IN (N'normal', N'authorization')`)
  ).recordset;
  const conditions = (
    await request().input('r', sql.Int, requestId).query<RouteCondition>(`
      SELECT tco.id_task, tco.id_option, o.id_form_field
      FROM task_condition_option tco
      INNER JOIN process_form_field_option o ON o.id = tco.id_option
      INNER JOIN task_process_category tpc ON tpc.id = tco.id_task
      INNER JOIN process_category_request_general pcrg ON pcrg.id_process_category = tpc.id_process_category
      WHERE pcrg.id_request_general = @r`)
  ).recordset;
  const instances = (
    await request().input('r', sql.Int, requestId).query<RouteInstance & { assigned_name: string | null }>(`
      SELECT trg.id, trg.id_task, trg.id_status, u.name AS assigned_name
      FROM task_request_general trg WITH (UPDLOCK)
      INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
      LEFT JOIN [user] u ON u.id = trg.id_assigned
      WHERE trg.id_request_general = @r AND NOT ${orionInternalTaskSql('trg', 'tpc')}
      ORDER BY trg.id`)
  ).recordset;
  const selectedOptions = await requestOptionIds(tx, requestId);

  const out: ReroutedTask[] = [];
  for (const move of planReroute({ templates, conditions, selectedOptions, changedFields, instances })) {
    const target = templates.find((t) => t.id_task === move.toTask)!;
    const byOption = await optionAssignees(tx, move.toTask, selectedOptions);
    const byTemplate = byOption.length
      ? byOption
      : dedupeAssigneeRows(
          (
            await request().input('t', sql.Int, move.toTask).query<{ id_task: number; id_user: string }>(`
              SELECT utrg.id_task, ${effectiveAssigneeSql('utrg.id_user')} AS id_user
              FROM user_task_request_general utrg
              ${delegatedAssigneeApply('utrg.id_task', 'utrg.id_user')}
              WHERE utrg.id_task = @t`)
          ).recordset
        );
    const users: (string | null)[] = byTemplate.map((a: { id_user: string }) => a.id_user).filter(Boolean);
    if (!users.length) {
      // An authorization may live in the shared pool; a normal task without assignee cannot move.
      if (!target.is_authorization) continue;
      users.push(null);
    }

    const from = instances.find((i) => i.id === move.instanceIds[0])?.assigned_name ?? null;
    for (const [i, userId] of users.entries()) {
      const instanceId = move.instanceIds[i];
      const q = request().input('t', sql.Int, move.toTask).input('u', sql.NVarChar(50), userId);
      const saved = instanceId
        ? await q.input('id', sql.Int, instanceId).query<{ id: number }>(`
            UPDATE task_request_general
            SET id_task = @t, id_assigned = @u, id_status = 4, resolution = NULL, start_date = NULL
            OUTPUT INSERTED.id
            WHERE id = @id AND id_status NOT IN (2, 3)`)
        : await q.input('r', sql.Int, requestId).query<{ id: number }>(`
            INSERT INTO task_request_general (id_request_general, id_task, id_status, id_assigned)
            OUTPUT INSERTED.id VALUES (@r, @t, 4, @u)`);
      if (!saved.recordset[0]) continue;
      const name = userId
        ? (await request().input('u', sql.NVarChar(50), userId).query<{ name: string | null }>('SELECT name FROM [user] WHERE id = @u')).recordset[0]?.name
        : null;
      out.push({ taskId: saved.recordset[0].id, taskName: target.task, from, to: name ?? null, userId });
    }
    for (const surplus of move.instanceIds.slice(users.length)) {
      await request().input('id', sql.Int, surplus).input('note', sql.NVarChar(500), 'La tarea pasó a otro responsable por un cambio en la solicitud.').query(`
        UPDATE task_request_general SET id_status = 3, resolution = @note, end_date = GETDATE(), date_resolution = GETDATE()
        WHERE id = @id AND id_status NOT IN (2, 3)`);
    }
  }
  return out;
}
