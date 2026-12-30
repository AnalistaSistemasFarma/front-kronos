import {
  fireAndForgetNotification,
  isRequestClosedStatus,
  notifyRequestClosed,
} from '../../../../lib/notificationEvents.js';
import { sql, withMssqlPool } from '../../../../lib/mssqlPool';
import { closeLinkedOriginTask } from '../../../../lib/workflow/closeLinkedOriginTask.js';
import {
  cancelOpenOrionInternalTasks,
  orionInternalTaskSql,
} from '../../../../lib/orion/internalTasks';
import {
  closeOpenTasksOnReturn,
  reopenTasksClosedOnReturn,
  openSlaPause,
  closeSlaPause,
} from '../../../../lib/requests-general/returnedTasks.js';
import { authorizeRequestAction } from '../../../../lib/requests-general/requestActor';
import { requestMayCelebrate } from '../../../../lib/workflow/celebrationMarker';
import { asksCelebration } from '../../../../lib/ui/celebration';

export async function POST(req) {
  try {
    const body = await req.json();
    const { id, status, process_category, resolucion } = body;

    if (!id) {
      return new Response(
        JSON.stringify({
          error: 'Campos obligatorios faltantes',
          details:
            'Por favor complete todos los campos requeridos antes de actualizar la solicitud.',
        }),
        { status: 400 }
      );
    }

    const actor = await withMssqlPool((pool) =>
      authorizeRequestAction(pool, {
        requestId: id,
        claimedUserId: body.id_technical,
        action: { kind: 'update', status, processCategory: process_category },
      })
    );
    if (!actor.ok) {
      return new Response(JSON.stringify({ error: actor.error }), { status: actor.status });
    }

    // Al cerrar la solicitud (Resuelto=2 / Cancelado=3) todas sus tareas deben estar
    // cerradas también. Si alguna sigue abierta, se bloquea el cierre y se informa
    // cuáles faltan y su responsable. El proceso interno de firma (firmar, autorizar
    // firma, validar documento) no cuenta: se cancela junto con el cierre.
    if (isRequestClosedStatus(status)) {
      const pendingTasks = await withMssqlPool(async (pool) => {
        const result = await pool
          .request()
          .input('id', sql.Int, id)
          .query(`
            SELECT tpc.task AS task_name, u.name AS assigned_name, sc.status AS status_name
            FROM task_request_general trg
            INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
            LEFT JOIN [user] u ON u.id = trg.id_assigned
            INNER JOIN status_case sc ON sc.id_status_case = trg.id_status
            WHERE trg.id_request_general = @id AND trg.id_status NOT IN (2, 3)
              AND NOT ${orionInternalTaskSql('trg', 'tpc')}
            ORDER BY tpc.display_order, trg.id
          `);
        return result.recordset;
      });

      if (pendingTasks.length > 0) {
        const lines = pendingTasks.map(
          (t) =>
            `• ${t.task_name} — Responsable: ${t.assigned_name || 'Sin asignar'} (${t.status_name})`
        );
        return new Response(
          JSON.stringify({
            error:
              'No se puede cerrar la solicitud porque hay tareas sin resolver o cancelar:\n' +
              lines.join('\n'),
            pendingTasks,
          }),
          { status: 409 }
        );
      }
    }

    const { prevRow } = await withMssqlPool(async (pool) => {
      const transaction = new sql.Transaction(pool);
      await transaction.begin();

      try {
        const prevResult = await new sql.Request(transaction)
          .input('id', sql.Int, id)
          .query(`
          SELECT rg.status_req, rg.subject_request, rg.id_requester, rg.id_origin_task
          FROM requests_general rg
          WHERE rg.id = @id
        `);
        const prevRow = prevResult.recordset[0];

        const updateCaseQuery = `
        UPDATE requests_general
        SET
          status_req = @status,
          resolution = @resolucion,
          id_executor_final = @id_executor_final,
          date_resolution = CASE 
            WHEN @resolucion IS NOT NULL AND LTRIM(RTRIM(@resolucion)) <> '' 
            THEN GETDATE()
            ELSE date_resolution
          END
        WHERE id = @id
      `;

        const updateCaseRequest = new sql.Request(transaction);
        updateCaseRequest.input('status', sql.Int, status);
        updateCaseRequest.input('resolucion', sql.NVarChar(255), resolucion || null);
        updateCaseRequest.input('id_executor_final', sql.NVarChar(1000), actor.userId);
        updateCaseRequest.input('id', sql.Int, id);

        await updateCaseRequest.query(updateCaseQuery);

        if (process_category) {
          const updateCategoryQuery = `
          UPDATE process_category_request_general
          SET id_process_category = @process_category
          WHERE id_request_general = @id
        `;

          const updateCategoryRequest = new sql.Request(transaction);
          updateCategoryRequest.input('process_category', sql.Int, process_category);
          updateCategoryRequest.input('id', sql.Int, id);

          await updateCategoryRequest.query(updateCategoryQuery);
        }

        if (Number(prevRow?.status_req) === 7 && Number(status) === 1) {
          await new sql.Request(transaction)
            .input('id', sql.Int, id)
            .query(`
              UPDATE trg
              SET trg.id_status = 4,
                  trg.resolution = NULL,
                  trg.date_resolution = NULL
              FROM task_request_general trg
              INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
              WHERE trg.id_request_general = @id
                AND trg.id_status = 3
                AND tpc.is_authorization = 1
            `);
          await reopenTasksClosedOnReturn(transaction, id);
        }

        if (Number(status) === 7 && Number(prevRow?.status_req) !== 7) {
          await closeOpenTasksOnReturn(transaction, id);
          await openSlaPause(transaction, id);
        }

        // Leaving "Devuelta" (reopened, resolved or cancelled): the SLA clock runs again.
        if (Number(prevRow?.status_req) === 7 && Number(status) !== 7) {
          await closeSlaPause(transaction, id);
        }

        if (isRequestClosedStatus(status)) {
          await cancelOpenOrionInternalTasks(
            transaction,
            id,
            'Solicitud cerrada: el proceso de firma ya no queda como tarea pendiente.'
          );
        }

        await transaction.commit();
        return { prevRow };
      } catch (dbError) {
        await transaction.rollback();
        throw dbError;
      }
    });

    const prevStatus = prevRow?.status_req ?? null;
    const nextStatus = status ?? null;

    if (isRequestClosedStatus(nextStatus) && !isRequestClosedStatus(prevStatus)) {
      fireAndForgetNotification(
        notifyRequestClosed({
          requestId: id,
          subject: prevRow?.subject_request,
          requesterUserId: prevRow?.id_requester,
          statusId: nextStatus,
        })
      );

      if (prevRow?.id_origin_task) {
        fireAndForgetNotification(
          withMssqlPool((pool) =>
            closeLinkedOriginTask(pool, {
              originTaskId: prevRow.id_origin_task,
              mirroredStatus: Number(nextStatus),
              closedByUserId: actor.userId,
              linkedRequestId: id,
            })
          )
        );
      }
    }

    // The close is already saved: this read only decides the emojis. The process may have moved in this same call,
    // so the one it had before counts too; when that one is not known there is no celebration.
    const originalProcess = actor.processCategoryId;
    const celebrate =
      asksCelebration(req) &&
      Number(status) === 2 &&
      Boolean(originalProcess) &&
      (await requestMayCelebrate(id, originalProcess));

    return new Response(
      JSON.stringify({
        message: 'Caso actualizado exitosamente',
        success: true,
        celebrate,
      }),
      { status: 200 }
    );
  } catch (dbError) {
    console.error('Error en el proceso de actualización:', dbError);

    return new Response(
      JSON.stringify({
        error: 'Error al actualizar el caso en la base de datos',
        details: 'No se pudo guardar la información. Por favor intente nuevamente.',
        technical: dbError.message,
      }),
      { status: 500 }
    );
  }
}
