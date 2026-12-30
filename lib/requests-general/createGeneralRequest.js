import sql from 'mssql';
import sqlConfig from '../../dbconfig.js';
import { orionSignatureTemplateSql } from '../orion/internalTasks';
import { resolveAuthorizationAssigneeEmail } from './authorizationAssigneeRules';
import { nextConsecutive, optionAssigneesByTask, rulesFor } from '../workflow/optionRules';
import { assertProcessNotBlocked } from './processBlockQuery';
import { dedupeAssigneeRows, delegatedAssigneeApply, effectiveAssigneeSql } from './reassignmentDelegation';
import { applyTablePrefillToRequest } from './tablePrefillDb';

/**
 * Crea una solicitud general (requests_general) con su proceso, la instanciación
 * de tareas (lazy para secuenciales) y las respuestas de los campos del formulario.
 *
 * Es la lógica COMPARTIDA entre el flujo interno (create-request/route.js, usuario
 * logueado) y el flujo público sin login (api/public/external-form/[id]/submit).
 * No dispara notificaciones: devuelve processEmail/taskEmails para que el llamador
 * decida qué notificar (así el submit público notifica al encargado igual que el interno).
 *
 * @param {Object} params
 * @param {number|string} params.company     id_company (numérico)
 * @param {string}        params.subject      asunto (ya saneado por el llamador)
 * @param {string}        params.descripcion  descripción (ya saneada por el llamador)
 * @param {number|string} params.process      id del process_category
 * @param {string}        params.createdby    id del solicitante (NVARCHAR user.id)
 * @param {string}        [params.url]        url opcional
 * @param {Array}         [params.formValues] [{ id_field, id_option?, value_text? }]
 * @param {boolean}       [params.allowBlocked] true only for saved drafts, continuations of an existing request and
 *   scheduled jobs. By default a temporarily blocked process throws ProcessBlockedError and nothing is written.
 * @param {number}        [params.sourceRequestId] request a scheduled follow-up comes from (requests_general.id_source_request)
 * @returns {Promise<{ id_request: number, processEmail: string|null, processEmails: string[], taskEmails: string[] }>}
 */
export async function createGeneralRequest({
  company,
  subject,
  descripcion,
  process,
  createdby,
  url,
  formValues,
  originTaskId,
  sourceRequestId = null,
  allowBlocked = false,
}) {
  const pool = await sql.connect(sqlConfig);
  if (!allowBlocked) await assertProcessNotBlocked(pool, process);
  const transaction = new sql.Transaction(pool);

  await transaction.begin();

  try {
    const insertRequest = `
      INSERT INTO requests_general (
        description,
        subject_request,
        id_company,
        id_requester,
        status_req,
        url,
        id_origin_task
      )
      OUTPUT INSERTED.id
      VALUES (
        @descripcion,
        @subject,
        @company,
        @createdby,
        1,
        @url,
        @id_origin_task
      );
    `;

    const reqInsert = new sql.Request(transaction);
    reqInsert.input('descripcion', sql.NVarChar(1000), descripcion);
    reqInsert.input('subject', sql.NVarChar(255), subject);
    reqInsert.input('company', sql.Int, company);
    reqInsert.input('createdby', sql.NVarChar(255), createdby);
    reqInsert.input('url', sql.NVarChar(1000), url);
    reqInsert.input('id_origin_task', sql.Int, originTaskId ?? null);

    const insertResult = await reqInsert.query(insertRequest);
    const newRequestId = insertResult.recordset[0].id;

    if (sourceRequestId) {
      await new sql.Request(transaction)
        .input('id_request', sql.Int, newRequestId)
        .input('id_source_request', sql.Int, sourceRequestId)
        .query('UPDATE requests_general SET id_source_request = @id_source_request WHERE id = @id_request');
    }

    const insertProcess = `
      INSERT INTO process_category_request_general
      (id_request_general, id_process_category)
      VALUES (@id_request, @process);
    `;

    await new sql.Request(transaction)
      .input('id_request', sql.Int, newRequestId)
      .input('process', sql.Int, process)
      .query(insertProcess);

    // Option rules (2026-11-24): consecutive (AU-0001) and SLA from the chosen options.
    const chosenOptions = (Array.isArray(formValues) ? formValues : []).filter((fv) => fv && fv.id_option != null).map((fv) => Number(fv.id_option));
    const rules = await rulesFor(transaction, process, chosenOptions);
    let consecutive = null;
    if (rules.prefix || rules.sla) {
      consecutive = rules.prefix ? await nextConsecutive(transaction, company, rules.prefix) : null;
      await new sql.Request(transaction)
        .input('id', sql.Int, newRequestId)
        .input('consecutive', sql.NVarChar(30), consecutive)
        .input('sla_value', sql.Int, rules.sla ? rules.sla.value : null)
        .input('sla_unit', sql.NVarChar(16), rules.sla ? rules.sla.unit : null)
        .query('UPDATE requests_general SET consecutive = @consecutive, sla_value = @sla_value, sla_unit = @sla_unit WHERE id = @id');
    }

    // LEFT JOIN (no INNER): así también aparecen las tareas SIN responsable asignado.
    // Las de autorización sin responsable se instancian igual (id_assigned = NULL); las
    // normales sin responsable se omiten en el loop de abajo.
    const getTasksQuery = `
      SELECT
        tpc.id AS id_task,
        tpc.is_sequential,
        tpc.display_order,
        tpc.is_authorization,
        tpc.task_kind,
        (SELECT TOP 1 d.mode FROM dbo.task_doc_template d WHERE d.id_task = tpc.id) AS doc_mode,
        ${effectiveAssigneeSql('utrg.id_user')} AS id_user,
        u.email
      FROM task_process_category tpc
      LEFT JOIN user_task_request_general utrg
        ON utrg.id_task = tpc.id
      -- Reasignaciones activas: las tareas nuevas van a quien recibió la reasignación.
      ${delegatedAssigneeApply('tpc.id', 'utrg.id_user')}
      LEFT JOIN [user] u
        ON u.id = ${effectiveAssigneeSql('utrg.id_user')}
      WHERE tpc.id_process_category = @process
        AND tpc.active = 1
        AND NOT ${orionSignatureTemplateSql('tpc')}
        -- Tareas SAP condicionadas al resultado de la autorización (si se rechaza,
        -- si se envía a cotizar): se crean solo cuando ocurre (lib/workflow-sap/outcomeTasks).
        AND NOT (tpc.task_kind = N'sap_executor' AND EXISTS (
          SELECT 1 FROM dbo.task_sap_action sa
          WHERE sa.id_task = tpc.id AND sa.active = 1 AND sa.trigger_event IN (N'on_reject', N'on_quote')))
      ORDER BY tpc.display_order, tpc.id;
    `;

    const tasksResult = await new sql.Request(transaction)
      .input('process', sql.Int, process)
      .query(getTasksQuery);

    // Condiciones por opción de las tareas (M:N). Una tarea condicionada solo se instancia
    // si se eligió alguna de sus opciones ligadas (OR); sin condiciones se instancia siempre.
    const taskCondResult = await new sql.Request(transaction)
      .input('process', sql.Int, process)
      .query(`
        SELECT tco.id_task, tco.id_option
        FROM task_condition_option tco
        INNER JOIN task_process_category tpc ON tpc.id = tco.id_task
        WHERE tpc.id_process_category = @process AND tpc.active = 1
      `);
    const taskConditions = {}; // id_task -> [id_option]
    for (const row of taskCondResult.recordset) {
      (taskConditions[row.id_task] ||= []).push(row.id_option);
    }
    // Opciones elegidas por el usuario (llegan en el body; aún no están en request_form_value).
    const selectedOptions = new Set(
      (Array.isArray(formValues) ? formValues : [])
        .filter((fv) => fv && fv.id_option != null)
        .map((fv) => Number(fv.id_option))
    );
    const taskEligible = (idTask) => {
      const conds = taskConditions[idTask];
      return !conds || conds.length === 0 || conds.some((o) => selectedOptions.has(o));
    };

    const eligibleBase = dedupeAssigneeRows(tasksResult.recordset).filter((r) => taskEligible(r.id_task));

    // Option rules (2026-11-24): a task assignee can depend on a chosen option
    // (e.g. the leader of «Área responsable»); when there is a rule, it replaces the template assignees.
    const byOption = await optionAssigneesByTask(transaction, process, [...selectedOptions]);
    const eligibleTaskRows = [];
    const seenTasks = new Set();
    for (const r of eligibleBase) {
      const asg = byOption.get(r.id_task);
      if (!asg || !asg.length) {
        eligibleTaskRows.push(r);
        continue;
      }
      if (seenTasks.has(r.id_task)) continue;
      seenTasks.add(r.id_task);
      for (const a of asg) eligibleTaskRows.push({ ...r, id_user: a.id_user, email: a.email });
    }

    // Creación diferida (lazy) de tareas secuenciales: al crear la solicitud solo se
    // instancian las tareas NO secuenciales (paralelas) + la PRIMERA del orden.
    const orderKey = (r) => [r.display_order ?? 0, r.id_task];
    const firstTaskRow = eligibleTaskRows.reduce((min, r) => {
      if (!min) return r;
      const [ma, mb] = orderKey(min);
      const [ra, rb] = orderKey(r);
      return ra < ma || (ra === ma && rb < mb) ? r : min;
    }, null);
    const firstTaskId = firstTaskRow ? firstTaskRow.id_task : null;

    const shouldCreateNow = (row) => !row.is_sequential || row.id_task === firstTaskId;

    const insertTaskQuery = `
      INSERT INTO task_request_general
      (id_request_general, id_task, id_status, id_assigned)
      VALUES (@id_request, @id_task, 4, @id_user);
    `;

    // Regla de enrutamiento: solicitante + proceso → autorizador fijo (evita bandeja compartida).
    let routedAuthAssigneeId = null;
    const needsAuthRoute = eligibleTaskRows.some(
      (r) => shouldCreateNow(r) && !!r.is_authorization && r.id_user == null
    );
    if (needsAuthRoute) {
      const meta = await new sql.Request(transaction)
        .input('process', sql.Int, process)
        .input('requester', sql.NVarChar, createdby)
        .query(`
          SELECT pc.process AS process_name, u.email AS requester_email
          FROM process_category pc
          CROSS JOIN [user] u
          WHERE pc.id = @process AND u.id = @requester
        `);
      const processName = meta.recordset[0]?.process_name ?? null;
      const requesterEmail = meta.recordset[0]?.requester_email ?? null;
      const assigneeEmail = resolveAuthorizationAssigneeEmail(requesterEmail, processName);
      if (assigneeEmail) {
        const asg = await new sql.Request(transaction)
          .input('email', sql.NVarChar, assigneeEmail)
          .query(`SELECT TOP 1 id FROM [user] WHERE LOWER(email) = LOWER(@email) AND isActive = 1`);
        routedAuthAssigneeId = asg.recordset[0]?.id ?? null;
      }
    }

    const createdRows = [];
    const docAutoCreated = new Set();

    for (const row of eligibleTaskRows) {
      if (!shouldCreateNow(row)) continue;

      // Plantilla de documento automática: la genera el sistema, una sola instancia y sin responsable.
      const isDocAuto = row.task_kind === 'doc_template' && row.doc_mode !== 'revisar';
      if (isDocAuto) {
        if (docAutoCreated.has(row.id_task)) continue;
        docAutoCreated.add(row.id_task);
      }
      const hasAssignee = row.id_user != null && !isDocAuto;
      const isAuthorization = !!row.is_authorization;
      // Tarea SAP: la ejecuta el sistema, no tiene responsable.
      const isSapTask = row.task_kind === 'sap_executor';

      // Tarea normal sin responsable: se omite. Autorización, Tarea SAP o Plantilla automática sin responsable: se crea con NULL.
      if (!hasAssignee && !isAuthorization && !isSapTask && !isDocAuto) continue;

      const assigneeId = hasAssignee
        ? row.id_user
        : isAuthorization
          ? routedAuthAssigneeId
          : null;

      await new sql.Request(transaction)
        .input('id_request', sql.Int, newRequestId)
        .input('id_task', sql.Int, row.id_task)
        .input('id_user', sql.NVarChar, assigneeId)
        .query(insertTaskQuery);

      createdRows.push(row);
    }

    // Guardar respuestas de los campos del formulario
    if (Array.isArray(formValues)) {
      for (const fv of formValues) {
        if (!fv || fv.id_field == null) continue;

        await new sql.Request(transaction)
          .input('id_request', sql.Int, newRequestId)
          .input('id_field', sql.Int, fv.id_field)
          .input('id_option', sql.Int, fv.id_option ?? null)
          .input('value_text', sql.NVarChar(sql.MAX), fv.value_text ?? null)
          .query(`
            INSERT INTO request_form_value
            (id_request_general, id_form_field, id_option, value_text)
            VALUES (@id_request, @id_field, @id_option, @value_text)
          `);
      }
    }

    // Tables that take their rows from another table (e.g. each area receives the order's products).
    await applyTablePrefillToRequest(transaction, sql, newRequestId);

    const processUserResult = await new sql.Request(transaction)
      .input('process', sql.Int, process)
      .query(`
        SELECT DISTINCT u.email
        FROM user_process_category_request_general upcrg
        INNER JOIN process_category pc ON pc.id = upcrg.id_process_category
        INNER JOIN [user] u ON u.id = upcrg.id_user
        WHERE pc.id = @process
          AND u.email IS NOT NULL
          AND LTRIM(RTRIM(u.email)) <> N''
      `);

    const processEmails = [
      ...new Set(
        processUserResult.recordset
          .map((r) => String(r.email || '').trim().toLowerCase())
          .filter(Boolean)
      ),
    ];
    const processEmail = processEmails[0] || null;

    const taskEmails = [
      ...new Set(
        createdRows
          .map((t) => String(t.email || '').trim().toLowerCase())
          .filter(Boolean)
      ),
    ];

    await transaction.commit();

    // Plantillas de documento automáticas: se generan en segundo plano (los valores ya quedaron guardados).
    if (docAutoCreated.size > 0) {
      void import('../workflow-doc/engine')
        .then((m) => m.runDocTemplates(newRequestId))
        .catch((e) => console.error('[createGeneralRequest] plantillas de documento', e));
    }

    return { id_request: newRequestId, consecutive, processEmail, processEmails, taskEmails };
  } catch (dbError) {
    await transaction.rollback();
    throw dbError;
  }
}
