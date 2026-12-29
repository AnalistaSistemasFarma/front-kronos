import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../auth/[...nextauth]/route';
import { checkCommittedDates } from '../../../../lib/workflow/followups';
import { sql, withMssqlPool } from '../../../../lib/mssqlPool';
import { fireConditionalTasksForRequest } from '../../../../lib/workflow/fireConditionalTasks.js';
import { MSG_REVIEWER_ONLY, normalizeEditScope, reviewerOf } from '../../../../lib/workflow/fieldEditScope';
import { rerouteConditionalTasks } from '../../../../lib/workflow/rerouteConditionalTasks';
import { authorizeRequestAction } from '../../../../lib/requests-general/requestActor';
import { finishStep, startStep } from '../../../../lib/workflow-sap/executionLog';
import { notifyActivityAssigned } from '../../../../lib/notificationEvents.js';
import { applyTablePrefillToRequest } from '../../../../lib/requests-general/tablePrefillDb';

export async function POST(req) {
  try {
    const body = await req.json();
    const { id_request, values } = body;

    if (!id_request || !Array.isArray(values) || values.length === 0) {
      return NextResponse.json(
        { error: 'id_request y values son requeridos' },
        { status: 400 }
      );
    }

    const idRequest = parseInt(id_request, 10);

    return await withMssqlPool(async (pool) => {
      const actor = await authorizeRequestAction(pool, { requestId: idRequest, action: { kind: 'fields' } });
      if (!actor.ok) {
        return NextResponse.json({ error: actor.error }, { status: actor.status });
      }

      const reqResult = await pool
        .request()
        .input('idRequest', sql.Int, idRequest)
        .query(
          `SELECT id, status_req, id_company, subject_request FROM requests_general WHERE id = @idRequest`
        );

      if (reqResult.recordset.length === 0) {
        return NextResponse.json(
          { error: 'Solicitud no encontrada' },
          { status: 404 }
        );
      }

      const statusReq = reqResult.recordset[0].status_req;
      if (statusReq === 2 || statusReq === 3) {
        return NextResponse.json(
          { error: 'La solicitud está cerrada; sus campos ya no se pueden editar' },
          { status: 403 }
        );
      }

      const fieldIds = values
        .map((v) => parseInt(v.id_field, 10))
        .filter((n) => Number.isInteger(n));

      if (fieldIds.length !== values.length) {
        return NextResponse.json(
          { error: 'Cada value debe incluir un id_field válido' },
          { status: 400 }
        );
      }

      const editableRequest = pool.request();
      const idParams = fieldIds.map((id, i) => {
        editableRequest.input(`f${i}`, sql.Int, id);
        return `@f${i}`;
      });
      const editableResult = await editableRequest.query(`
        SELECT id, field_label, edit_scope FROM process_form_field
        WHERE active = 1 AND editable = 1 AND id IN (${idParams.join(', ')})
      `);

      const editableIds = new Set(editableResult.recordset.map((r) => r.id));
      const notEditable = fieldIds.filter((id) => !editableIds.has(id));
      if (notEditable.length > 0) {
        return NextResponse.json(
          {
            error: 'Uno o más campos no están marcados como editables durante el proceso',
            fields: notEditable,
          },
          { status: 403 }
        );
      }

      // Fields of scope 'reviewer': the person must have an open task in the request (server-side check).
      const reviewerFields = editableResult.recordset.filter((r) => normalizeEditScope(r.edit_scope) === 'reviewer');
      const reviewerIds = new Set(reviewerFields.map((r) => r.id));
      let reviewerUserId = null;
      if (reviewerIds.size > 0) {
        const session = await getServerSession(authOptions);
        reviewerUserId = await reviewerOf(pool, idRequest, session?.user?.email);
        if (!reviewerUserId) {
          return NextResponse.json({ error: MSG_REVIEWER_ONLY, fields: [...reviewerIds] }, { status: 403 });
        }
      }

      const lockedCheckRequest = pool.request();
      const lockedParams = fieldIds.map((id, i) => {
        lockedCheckRequest.input(`l${i}`, sql.Int, id);
        return `@l${i}`;
      });
      lockedCheckRequest.input('idRequestLock', sql.Int, idRequest);
      const lockedResult = await lockedCheckRequest.query(`
        SELECT id_form_field FROM request_form_value
        WHERE id_request_general = @idRequestLock AND locked = 1
          AND id_form_field IN (${lockedParams.join(', ')})
      `);
      const lockedFields = lockedResult.recordset.filter((r) => !reviewerIds.has(r.id_form_field));
      if (lockedFields.length > 0) {
        return NextResponse.json(
          {
            error: 'El campo ya fue editado y quedó bloqueado; no se puede volver a editar',
            fields: lockedFields.map((r) => r.id_form_field),
          },
          { status: 403 }
        );
      }

      const condRequest = pool.request();
      const condParams = fieldIds.map((id, i) => {
        condRequest.input(`c${i}`, sql.Int, id);
        return `@c${i}`;
      });
      const condResult = await condRequest.query(`
        SELECT DISTINCT o.id_form_field
        FROM task_condition_option tco
        INNER JOIN process_form_field_option o ON o.id = tco.id_option
        WHERE o.id_form_field IN (${condParams.join(', ')})
      `);
      const conditionedFieldIds = new Set(condResult.recordset.map((r) => r.id_form_field));

      // 2026-11-26: committed dates of an action plan — the committed date is not changed and only ONE extension.
      const trackRequest = pool.request();
      const trackParams = fieldIds.map((id, i) => {
        trackRequest.input(`t${i}`, sql.Int, id);
        return `@t${i}`;
      });
      const trackResult = await trackRequest.query(`
        SELECT id_form_field, date_col, extension_col, status_col, done_value, warn_business_days, single_extension
        FROM dbo.process_date_tracking WHERE id_form_field IN (${trackParams.join(', ')})
      `);
      for (const cfg of trackResult.recordset) {
        const incoming = values.find((v) => parseInt(v.id_field, 10) === cfg.id_form_field);
        if (!incoming) continue;
        const prev = await pool
          .request()
          .input('r', sql.Int, Number(id_request))
          .input('f', sql.Int, cfg.id_form_field)
          .query('SELECT value_text FROM request_form_value WHERE id_request_general = @r AND id_form_field = @f');
        const before = tableRowsOf(prev.recordset[0]?.value_text);
        const after = tableRowsOf(incoming.value_text);
        const problem = checkCommittedDates(before, after, { ...cfg, single_extension: Boolean(cfg.single_extension) }, bogotaToday());
        if (problem) return NextResponse.json({ error: problem }, { status: 400 });
      }

      const before = reviewerIds.size > 0 ? await displayValues(pool, idRequest) : new Map();
      let rerouted = [];
      const transaction = new sql.Transaction(pool);
      try {
        await transaction.begin();

        for (const value of values) {
          const idField = parseInt(value.id_field, 10);
          const idOption =
            value.id_option !== undefined && value.id_option !== null
              ? parseInt(value.id_option, 10)
              : null;
          const valueText =
            value.value_text !== undefined && value.value_text !== null
              ? String(value.value_text)
              : null;

          const lockedValue = conditionedFieldIds.has(idField) && !reviewerIds.has(idField) ? 1 : 0;

          await new sql.Request(transaction)
            .input('idRequest', sql.Int, idRequest)
            .input('idField', sql.Int, idField)
            .input('idOption', sql.Int, idOption)
            .input('valueText', sql.NVarChar(sql.MAX), valueText)
            .input('locked', sql.Bit, lockedValue)
            .query(`
              IF EXISTS (
                SELECT 1 FROM request_form_value
                WHERE id_request_general = @idRequest AND id_form_field = @idField
              )
                UPDATE request_form_value
                SET id_option = @idOption, value_text = @valueText, locked = @locked
                WHERE id_request_general = @idRequest AND id_form_field = @idField;
              ELSE
                INSERT INTO request_form_value (id_request_general, id_form_field, id_option, value_text, locked)
                VALUES (@idRequest, @idField, @idOption, @valueText, @locked);
            `);
        }

        // Tables fed by another table get the new rows (only added; what an area wrote stays).
        await applyTablePrefillToRequest(transaction, sql, idRequest);

        rerouted = await rerouteConditionalTasks(transaction, {
          requestId: idRequest,
          changedFields: [...reviewerIds].filter((id) => conditionedFieldIds.has(id)),
        });

        await transaction.commit();
      } catch (dbError) {
        await transaction.rollback();
        throw dbError;
      }

      if (reviewerIds.size > 0) {
        const after = await displayValues(pool, idRequest);
        const { id_company: idCompany, subject_request: subject } = reqResult.recordset[0];
        for (const f of reviewerFields) {
          if (before.get(f.id) === after.get(f.id)) continue;
          await logStep({
            idRequest, idCompany, idUser: reviewerUserId, stepKind: 'human', triggeredBy: 'user', actionKey: 'field_change',
            stepName: `Cambió ${f.field_label}: de ${before.get(f.id) ?? 'vacío'} a ${after.get(f.id) ?? 'vacío'}`,
          });
        }
        for (const t of rerouted) {
          await logStep({
            idRequest, idCompany, idTaskRequest: t.taskId, stepKind: 'system', triggeredBy: 'server', actionKey: 'reroute',
            stepName: `La tarea ${t.taskName} pasó de ${t.from ?? 'sin responsable'} a ${t.to ?? 'la bandeja compartida'}`,
          });
          if (t.userId) {
            await notifyActivityAssigned({ taskId: t.taskId, userId: t.userId, requestId: idRequest, subject, taskName: t.taskName })
              .catch((e) => console.error('Error notificando la tarea reasignada:', e));
          }
        }
      }

      try {
        await fireConditionalTasksForRequest(pool, { requestId: idRequest });
      } catch (fireErr) {
        console.error('Error disparando tareas condicionadas:', fireErr);
      }

      return NextResponse.json(
        {
          message: 'Valores actualizados correctamente',
          count: values.length,
          rerouted: rerouted.map((t) => ({ task: t.taskName, to: t.to })),
        },
        { status: 200 }
      );
    });
  } catch (err) {
    console.error('Error en update-form-values:', err);
    return NextResponse.json(
      { error: 'Error procesando la solicitud', details: err.message },
      { status: 500 }
    );
  }
}

/** Readable value of each field of the request (option label or text), to log what changed. */
async function displayValues(pool, idRequest) {
  const r = await pool.request().input('r', sql.Int, idRequest).query(`
    SELECT v.id_form_field, COALESCE(o.option_label, LEFT(v.value_text, 60)) AS shown
    FROM request_form_value v LEFT JOIN process_form_field_option o ON o.id = v.id_option
    WHERE v.id_request_general = @r`);
  return new Map(r.recordset.map((x) => [x.id_form_field, x.shown]));
}

async function logStep(step) {
  await finishStep(await startStep(step), { status: 'ok' });
}

/** Rows of a table field value ({ rows: [...] } JSON); [] if empty or invalid. */
function tableRowsOf(valueText) {
  try {
    const v = JSON.parse(String(valueText ?? ''));
    return Array.isArray(v?.rows) ? v.rows : [];
  } catch {
    return [];
  }
}

function bogotaToday() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
}
