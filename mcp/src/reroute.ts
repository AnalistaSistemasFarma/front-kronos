/**
 * Live rerouting of open conditional tasks when an agent changes a field with edit_scope 'reviewer'
 * (2026-12-22). Replicates lib/workflow/rerouteConditionalTasks.ts of the app because the MCP is a
 * separate package: keep planReroute in sync in both files.
 */
import { Prisma } from './db.js';
import type { TxClient } from './write.js';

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
  id_task_request: number;
  task: string;
  from: string | null;
  to: string | null;
}

/** Applies the plan in the tool transaction, with the bell notification and the history step. */
export async function rerouteConditionalTasks(tx: TxClient, requestId: number, changedFields: number[]): Promise<ReroutedTask[]> {
  if (!changedFields.length) return [];
  const templates = await tx.$queryRaw<(RouteTemplate & { task: string; is_authorization: boolean | null })[]>(Prisma.sql`
    SELECT tpc.id AS id_task, tpc.task, tpc.display_order, tpc.is_authorization
    FROM task_process_category tpc
    INNER JOIN process_category_request_general pcrg ON pcrg.id_process_category = tpc.id_process_category
    WHERE pcrg.id_request_general = ${requestId} AND tpc.active = 1 AND tpc.is_sequential = 1
      AND tpc.task_kind IN (N'normal', N'authorization')
  `);
  const conditions = await tx.$queryRaw<RouteCondition[]>(Prisma.sql`
    SELECT tco.id_task, tco.id_option, o.id_form_field
    FROM task_condition_option tco
    INNER JOIN process_form_field_option o ON o.id = tco.id_option
    INNER JOIN task_process_category tpc ON tpc.id = tco.id_task
    INNER JOIN process_category_request_general pcrg ON pcrg.id_process_category = tpc.id_process_category
    WHERE pcrg.id_request_general = ${requestId}
  `);
  // Signature tasks of Orion are not steps of the flow (lib/orion/internalTasks.ts).
  const instances = await tx.$queryRaw<(RouteInstance & { assigned_name: string | null })[]>(Prisma.sql`
    SELECT trg.id, trg.id_task, trg.id_status, u.name AS assigned_name
    FROM task_request_general trg WITH (UPDLOCK)
    LEFT JOIN [user] u ON u.id = trg.id_assigned
    WHERE trg.id_request_general = ${requestId}
      AND CHARINDEX(N'[orion', ISNULL(trg.resolution, N'')) = 0
    ORDER BY trg.id
  `);
  const selected = await tx.$queryRaw<{ id_option: number }[]>(Prisma.sql`
    SELECT id_option FROM request_form_value WHERE id_request_general = ${requestId} AND id_option IS NOT NULL
  `);

  const out: ReroutedTask[] = [];
  const plan = planReroute({ templates, conditions, selectedOptions: selected.map((s) => s.id_option), changedFields, instances });
  for (const move of plan) {
    const target = templates.find((t) => t.id_task === move.toTask)!;
    const byOption = await tx.$queryRaw<{ id_user: string }[]>(Prisma.sql`
      SELECT DISTINCT toa.id_user
      FROM task_option_assignee toa
      INNER JOIN request_form_value rfv ON rfv.id_option = toa.id_option AND rfv.id_request_general = ${requestId}
      INNER JOIN [user] u ON u.id = toa.id_user AND u.isActive = 1
      WHERE toa.id_task = ${move.toTask}
    `);
    const byTemplate = byOption.length
      ? byOption
      : await tx.$queryRaw<{ id_user: string }[]>(Prisma.sql`
          SELECT DISTINCT COALESCE(dlg.id_user, utrg.id_user) AS id_user
          FROM user_task_request_general utrg
          OUTER APPLY (
            SELECT TOP 1 d.users_after AS id_user
            FROM workflow_task_reassignment_detail d
            INNER JOIN workflow_task_reassignment w ON w.id = d.id_reassignment
            INNER JOIN [user] du ON du.id = d.users_after AND du.isActive = 1
            WHERE d.item_type = 'template_task' AND d.id_item = utrg.id_task AND d.users_before = utrg.id_user
              AND d.returned = 0 AND w.active = 1 AND w.returned_at IS NULL
            ORDER BY d.id_reassignment DESC
          ) dlg
          WHERE utrg.id_task = ${move.toTask} AND utrg.id_user IS NOT NULL
        `);
    const users: (string | null)[] = byTemplate.map((a) => a.id_user);
    if (!users.length) {
      // An authorization may live in the shared pool; a normal task without assignee cannot move.
      if (!target.is_authorization) continue;
      users.push(null);
    }

    const from = instances.find((i) => i.id === move.instanceIds[0])?.assigned_name ?? null;
    for (const [i, userId] of users.entries()) {
      const instanceId = move.instanceIds[i];
      const saved = instanceId
        ? await tx.$queryRaw<{ id: number }[]>(Prisma.sql`
            UPDATE task_request_general
            SET id_task = ${move.toTask}, id_assigned = ${userId}, id_status = 4, resolution = NULL, start_date = NULL
            OUTPUT INSERTED.id
            WHERE id = ${instanceId} AND id_status NOT IN (2, 3)
          `)
        : await tx.$queryRaw<{ id: number }[]>(Prisma.sql`
            INSERT INTO task_request_general (id_request_general, id_task, id_status, id_assigned)
            OUTPUT INSERTED.id VALUES (${requestId}, ${move.toTask}, 4, ${userId})
          `);
      const taskRequestId = saved[0]?.id;
      if (!taskRequestId) continue;
      const user = userId
        ? (await tx.$queryRaw<{ name: string | null; email: string | null }[]>(Prisma.sql`SELECT TOP 1 name, email FROM [user] WHERE id = ${userId}`))[0]
        : undefined;
      if (user?.email) {
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO notifications (email, title, body, url)
          VALUES (${user.email.trim()}, ${'Actividad asignada · SynerLink'}, ${`#${requestId} · ${target.task}`},
                  ${`/process/request-general/view-activities?id=${taskRequestId}&from=assigned-activities`})
        `);
      }
      const step = `La tarea ${target.task} pasó de ${from ?? 'sin responsable'} a ${user?.name ?? 'la bandeja compartida'}`;
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO dbo.workflow_execution_log
          (id_request_general, id_task_request, id_task, step_kind, step_name, action_key, triggered_by, status, attempt, id_company, finished_at)
        SELECT rg.id, ${taskRequestId}, ${move.toTask}, N'system', ${step.slice(0, 200)}, N'reroute', N'server', N'ok', 1, rg.id_company, SYSUTCDATETIME()
        FROM requests_general rg WHERE rg.id = ${requestId}
      `);
      out.push({ id_task_request: taskRequestId, task: target.task, from, to: user?.name ?? null });
    }
    for (const surplus of move.instanceIds.slice(users.length)) {
      await tx.$executeRaw(Prisma.sql`
        UPDATE task_request_general
        SET id_status = 3, resolution = ${'La tarea pasó a otro responsable por un cambio en la solicitud.'},
            end_date = GETDATE(), date_resolution = GETDATE()
        WHERE id = ${surplus} AND id_status NOT IN (2, 3)
      `);
    }
  }
  return out;
}
