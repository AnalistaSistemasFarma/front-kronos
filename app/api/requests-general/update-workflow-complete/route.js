import sql from 'mssql';
import { logFlowChange, requireFlowEditor } from '../../../../lib/workflow/flowAccess';
import sqlConfig from '../../../../dbconfig.js';
import { validateTaskAction } from '../../../../lib/workflow-sap/catalog';
import { normalizeEditScope } from '../../../../lib/workflow/fieldEditScope';

/**
 * Guarda el tipo de la tarea (normal | authorization | sap_executor | doc_template) y, si es una
 * tarea SAP, su acción del catálogo (disparador on_execute). Las acciones de otros
 * disparadores (efectos de autorizaciones) no se tocan aquí. La configuración de la
 * Plantilla de documento se guarda aparte (/api/workflow-doc/task-template).
 */
async function saveTaskKind(transaction, taskId, isAuthorization, isSapTask, sapActionKey, sapTrigger = 'on_execute', isDocTask = false) {
  const kind = isAuthorization ? 'authorization' : isSapTask ? 'sap_executor' : isDocTask ? 'doc_template' : 'normal';
  await new sql.Request(transaction)
    .input('id', sql.Int, taskId)
    .input('kind', sql.NVarChar(20), kind)
    .query(`UPDATE task_process_category SET task_kind = @kind WHERE id = @id`);
  await new sql.Request(transaction)
    .input('id', sql.Int, taskId)
    .input('kind', sql.NVarChar(20), kind)
    .query(`DELETE FROM dbo.task_sap_action WHERE id_task = @id AND (trigger_event IN (N'on_execute') OR (trigger_event IN (N'on_reject', N'on_quote') AND @kind = N'sap_executor') OR @kind <> N'authorization')`);
  if (isSapTask) {
    await new sql.Request(transaction)
      .input('id', sql.Int, taskId)
      .input('action', sql.NVarChar(50), String(sapActionKey))
      .input('trigger', sql.NVarChar(20), sapTrigger)
      .query(`INSERT INTO dbo.task_sap_action (id_task, trigger_event, action_key, display_order)
              VALUES (@id, @trigger, @action, 1)`);
  }
}

export async function POST(req) {
  try {
    const body = await req.json();

    const {
      id_process,
      // Datos del proceso (opcionales)
      process,
      description,
      active,
      id_status,
      cost_center,
      is_external,
      allows_follow_up_schedule,
      id_user_assigned,
      // Datos de tareas (opcionales)
      tasks,
      // Datos de archivos requeridos (opcionales)
      files,
      // Datos de campos condicionales (opcionales)
      formFields,
      // Flags para indicar qué actualizar
      updateProcess,
      updateTasks,
      updateFiles,
      updateFormFields
    } = body;

    if (!id_process) {
      return new Response(
        JSON.stringify({ error: 'ID del proceso es requerido' }),
        { status: 400 }
      );
    }

    // 2026-11-24: only who administers flows (and, if restricted, its editors) changes it.
    const guard = await requireFlowEditor(id_process);
    if (guard instanceof Response) return guard;

    // Determinar qué actualizar basándose en los flags o en la presencia de datos
    const shouldUpdateProcess = updateProcess !== false && (process !== undefined || id_user_assigned !== undefined || is_external !== undefined || allows_follow_up_schedule !== undefined);
    const shouldUpdateTasks = updateTasks !== false && tasks && Array.isArray(tasks) && tasks.length > 0;
    const shouldUpdateFiles = updateFiles !== false && files && Array.isArray(files) && files.length > 0;
    const shouldUpdateFormFields = updateFormFields !== false && formFields && Array.isArray(formFields) && formFields.length > 0;

    if (!shouldUpdateProcess && !shouldUpdateTasks && !shouldUpdateFiles && !shouldUpdateFormFields) {
      return new Response(
        JSON.stringify({ error: 'No hay datos para actualizar. Proporcione datos del proceso, tareas, archivos o campos.' }),
        { status: 400 }
      );
    }

    const pool = await sql.connect(sqlConfig);
    const transaction = new sql.Transaction(pool);

    try {
      await transaction.begin();

      // Mapa tempId(opción nueva) -> id real, para resolver condición de archivos
      const optionTempToId = {};

      const results = {
        process: null,
        tasks: [],
        files: [],
        formFields: []
      };

      // Actualizar proceso si es necesario
      if (shouldUpdateProcess) {
        // Validar datos requeridos para actualizar proceso
        if (process !== undefined && (!process || !process.trim())) {
          await transaction.rollback();
          return new Response(
            JSON.stringify({ error: 'El nombre del proceso no puede estar vacío' }),
            { status: 400 }
          );
        }

        if (id_user_assigned !== undefined && !id_user_assigned) {
          await transaction.rollback();
          return new Response(
            JSON.stringify({ error: 'El usuario asignado es requerido para el proceso' }),
            { status: 400 }
          );
        }

        // Construir query de actualización dinámicamente
        const updateFields = [];
        const processRequest = new sql.Request(transaction);
        processRequest.input('id_process', sql.Int, id_process);

        if (process !== undefined) {
          updateFields.push('process = @process');
          processRequest.input('process', sql.NVarChar(1000), process);
        }

        if (description !== undefined) {
          updateFields.push('description = @description');
          processRequest.input('description', sql.NVarChar(sql.MAX), description || null);
        }

        if (active !== undefined) {
          updateFields.push('active = @active');
          processRequest.input('active', sql.Int, active);
        }

        if (id_status !== undefined) {
          updateFields.push('id_status = @id_status');
          processRequest.input('id_status', sql.Int, id_status);
        }

        if (cost_center !== undefined) {
          updateFields.push('cost_center = @cost_center');
          processRequest.input('cost_center', sql.NVarChar(1000), cost_center || null);
        }

        // Formulario externo (acceso sin login)
        if (is_external !== undefined) {
          updateFields.push('is_external = @is_external');
          processRequest.input('is_external', sql.Bit, is_external ? 1 : 0);
        }

        if (allows_follow_up_schedule !== undefined) {
          updateFields.push('allows_follow_up_schedule = @allows_follow_up_schedule');
          processRequest.input('allows_follow_up_schedule', sql.Bit, allows_follow_up_schedule ? 1 : 0);
        }

        // Ejecutar actualización del proceso si hay campos para actualizar
        if (updateFields.length > 0) {
          const updateProcessQuery = `
            UPDATE process_category
            SET ${updateFields.join(', ')}
            WHERE id = @id_process
          `;

          await processRequest.query(updateProcessQuery);
        }

        // Actualizar usuario asignado al proceso si se proporciona
        if (id_user_assigned !== undefined) {
          const deleteAssignedQuery = `
            DELETE FROM user_process_category_request_general
            WHERE id_process_category = @id_process
          `;

          await new sql.Request(transaction)
            .input('id_process', sql.Int, id_process)
            .query(deleteAssignedQuery);

          const insertAssignedQuery = `
            INSERT INTO user_process_category_request_general
            (id_process_category, id_user)
            VALUES (@id_process, @id_user)
          `;

          await new sql.Request(transaction)
            .input('id_process', sql.Int, id_process)
            .input('id_user', sql.NVarChar(1000), id_user_assigned)
            .query(insertAssignedQuery);
        }

        results.process = { success: true };
      }

      // Condiciones (M:N) de tareas: se recolectan aquí y se aplican en una pasada posterior,
      // cuando ya existen todas las opciones nuevas (optionTempToId poblado).
      const taskConditionSets = []; // { taskId, condition_option_ids }

      // Actualizar tareas si es necesario
      if (shouldUpdateTasks) {
        for (const task of tasks) {
          const { id, task: taskName, active: taskActive, cost, cost_center: taskCostCenter, id_user_assigned: taskUserAssigned, is_sequential: taskIsSequential, display_order: taskDisplayOrder, is_authorization: taskIsAuthorization, type_authorization: taskTypeAuthorization, id_linked_process: taskLinkedProcess, closes_request: taskClosesRequest, condition_option_ids: taskConditionOptionIds, task_kind: taskKindIn, sap_action_key: taskSapActionKey, sap_trigger: taskSapTriggerIn, action } = task;
          const taskSapTrigger = ['on_execute', 'on_reject', 'on_quote'].includes(taskSapTriggerIn) ? taskSapTriggerIn : 'on_execute';

          // Tarea SAP: la ejecuta el sistema con una acción del catálogo (no es autorización).
          const isSapTask = !taskIsAuthorization && taskKindIn === 'sap_executor';
          // Plantilla de documento: genera un documento con los valores del formulario.
          const isDocTask = !taskIsAuthorization && taskKindIn === 'doc_template';
          if (isSapTask && (action === 'create' || action === 'update')) {
            const sapErrors = validateTaskAction({ taskKind: 'sap_executor', actionKey: String(taskSapActionKey || ''), trigger: taskSapTrigger });
            if (sapErrors.length > 0) throw new Error(`Tarea SAP ${taskName}: ${sapErrors.join(' ')}`);
          }

          if (action === 'create') {
            // Crear nueva tarea
            if (!taskName || !taskName.trim()) {
              continue; // Saltar tareas sin nombre
            }

            const insertTaskQuery = `
              INSERT INTO task_process_category
              (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, closes_request)
              OUTPUT INSERTED.id
              VALUES (@task, @id_process, @active, @cost, @cost_center, @is_sequential, @display_order, @is_authorization, @type_authorization, @id_linked_process, @closes_request)
            `;

            const taskRequest = new sql.Request(transaction);
            taskRequest.input('task', sql.NVarChar(1000), taskName);
            taskRequest.input('id_process', sql.Int, id_process);
            taskRequest.input('active', sql.Int, taskActive !== undefined ? taskActive : 1);
            taskRequest.input('cost', sql.Numeric(12, 0), cost || 0);
            taskRequest.input('cost_center', sql.NVarChar(1000), taskCostCenter || null);
            taskRequest.input('is_sequential', sql.Bit, taskIsSequential ? 1 : 0);
            taskRequest.input('display_order', sql.Int, taskDisplayOrder ?? null);
            taskRequest.input('is_authorization', sql.Bit, taskIsAuthorization ? 1 : 0);
            taskRequest.input('type_authorization', sql.Int, taskIsAuthorization ? (taskTypeAuthorization ?? null) : null);
            taskRequest.input('id_linked_process', sql.Int, taskLinkedProcess ?? null);
            taskRequest.input('closes_request', sql.Bit, taskClosesRequest ? 1 : 0);

            const taskResult = await taskRequest.query(insertTaskQuery);
            const newTaskId = taskResult.recordset[0].id;

            taskConditionSets.push({
              taskId: newTaskId,
              condition_option_ids: Array.isArray(taskConditionOptionIds) ? taskConditionOptionIds : [],
            });

            // Asignar usuario a la tarea si existe
            if (taskUserAssigned) {
              const insertUserTaskQuery = `
                INSERT INTO user_task_request_general
                (id_task, id_user)
                VALUES (@id_task, @id_user)
              `;

              await new sql.Request(transaction)
                .input('id_task', sql.Int, newTaskId)
                .input('id_user', sql.NVarChar(1000), taskUserAssigned)
                .query(insertUserTaskQuery);
            }

            await saveTaskKind(transaction, newTaskId, taskIsAuthorization, isSapTask, taskSapActionKey, taskSapTrigger, isDocTask);
            results.tasks.push({ action: 'create', id: newTaskId, success: true });

          } else if (action === 'update' && id) {
            // Actualizar tarea existente
            const updateTaskQuery = `
              UPDATE task_process_category
              SET
                task = @task,
                active = @active,
                cost = @cost,
                cost_center = @cost_center,
                is_sequential = @is_sequential,
                display_order = @display_order,
                is_authorization = @is_authorization,
                type_authorization = @type_authorization,
                id_linked_process = @id_linked_process,
                closes_request = @closes_request
              WHERE id = @id
            `;

            const taskRequest = new sql.Request(transaction);
            taskRequest.input('id', sql.Int, id);
            taskRequest.input('task', sql.NVarChar(1000), taskName);
            taskRequest.input('active', sql.Int, taskActive !== undefined ? taskActive : 1);
            taskRequest.input('cost', sql.Numeric(12, 0), cost || 0);
            taskRequest.input('cost_center', sql.NVarChar(1000), taskCostCenter || null);
            taskRequest.input('is_sequential', sql.Bit, taskIsSequential ? 1 : 0);
            taskRequest.input('display_order', sql.Int, taskDisplayOrder ?? null);
            taskRequest.input('is_authorization', sql.Bit, taskIsAuthorization ? 1 : 0);
            taskRequest.input('type_authorization', sql.Int, taskIsAuthorization ? (taskTypeAuthorization ?? null) : null);
            taskRequest.input('id_linked_process', sql.Int, taskLinkedProcess ?? null);
            taskRequest.input('closes_request', sql.Bit, taskClosesRequest ? 1 : 0);

            await taskRequest.query(updateTaskQuery);

            taskConditionSets.push({
              taskId: id,
              condition_option_ids: Array.isArray(taskConditionOptionIds) ? taskConditionOptionIds : [],
            });

            // Actualizar usuario asignado
            // Primero eliminar asignación anterior
            const deleteUserTaskQuery = `
              DELETE FROM user_task_request_general
              WHERE id_task = @id_task
            `;

            await new sql.Request(transaction)
              .input('id_task', sql.Int, id)
              .query(deleteUserTaskQuery);

            // Insertar nueva asignación si hay usuario
            if (taskUserAssigned) {
              const insertUserTaskQuery = `
                INSERT INTO user_task_request_general
                (id_task, id_user)
                VALUES (@id_task, @id_user)
              `;

              await new sql.Request(transaction)
                .input('id_task', sql.Int, id)
                .input('id_user', sql.NVarChar(1000), taskUserAssigned)
                .query(insertUserTaskQuery);
            }

            await saveTaskKind(transaction, id, taskIsAuthorization, isSapTask, taskSapActionKey, taskSapTrigger, isDocTask);
            results.tasks.push({ action: 'update', id, success: true });

          } else if (action === 'delete' && id) {
            // Eliminar tarea
            // Primero eliminar asignaciones de usuario
            const deleteUserTaskQuery = `
              DELETE FROM user_task_request_general
              WHERE id_task = @id_task
            `;

            await new sql.Request(transaction)
              .input('id_task', sql.Int, id)
              .query(deleteUserTaskQuery);

            // Eliminar las condiciones por opción de la tarea
            await new sql.Request(transaction)
              .input('id_task', sql.Int, id)
              .query(`DELETE FROM task_condition_option WHERE id_task = @id_task`);

            // Y sus acciones SAP
            await new sql.Request(transaction)
              .input('id_task', sql.Int, id)
              .query(`DELETE FROM dbo.task_sap_action WHERE id_task = @id_task`);

            // Luego eliminar la tarea
            const deleteTaskQuery = `
              UPDATE task_process_category
              SET
                active = 0
              WHERE id = @id
            `;

            await new sql.Request(transaction)
              .input('id', sql.Int, id)
              .query(deleteTaskQuery);

            results.tasks.push({ action: 'delete', id, success: true });
          }
        }
      }

      // Campos condicionales: se procesan ANTES de los archivos. Las condiciones (M:N) se
      // aplican en una pasada posterior, cuando ya existen todas las opciones nuevas.
      const fieldConditionSets = []; // { fieldId, condition_option_ids }

      if (shouldUpdateFormFields) {
        // Procesa las opciones (create/update/delete) de un campo dado
        const processOptions = async (fieldId, options) => {
          for (const opt of options || []) {
            if (opt.action === 'create') {
              if (!opt.option_label || !opt.option_label.trim()) continue;
              const optResult = await new sql.Request(transaction)
                .input('id_form_field', sql.Int, fieldId)
                .input('option_label', sql.NVarChar(255), opt.option_label)
                .query(`
                  INSERT INTO process_form_field_option
                  (id_form_field, option_label, active)
                  OUTPUT INSERTED.id
                  VALUES (@id_form_field, @option_label, 1)
                `);
              if (opt.tempId !== undefined && opt.tempId !== null) {
                optionTempToId[opt.tempId] = optResult.recordset[0].id;
              }
            } else if (opt.action === 'update' && opt.id) {
              await new sql.Request(transaction)
                .input('id', sql.Int, opt.id)
                .input('option_label', sql.NVarChar(255), opt.option_label)
                .query(`UPDATE process_form_field_option SET option_label = @option_label WHERE id = @id`);
            } else if (opt.action === 'delete' && opt.id) {
              await new sql.Request(transaction)
                .input('id', sql.Int, opt.id)
                .query(`UPDATE process_form_field_option SET active = 0 WHERE id = @id`);
              // Limpiar condiciones que dependían de esta opción
              await new sql.Request(transaction)
                .input('id', sql.Int, opt.id)
                .query(`DELETE FROM field_condition_option WHERE id_option = @id`);
              await new sql.Request(transaction)
                .input('id', sql.Int, opt.id)
                .query(`DELETE FROM file_condition_option WHERE id_option = @id`);
              await new sql.Request(transaction)
                .input('id', sql.Int, opt.id)
                .query(`DELETE FROM task_condition_option WHERE id_option = @id`);
            }
          }
        };

        for (const field of formFields) {
          const { id, field_label, field_type, required, editable, edit_scope, action, options, condition_option_ids, config_json } = field;
          // undefined = keep the saved scope.
          const editScope = edit_scope === undefined ? null : normalizeEditScope(edit_scope);

          if (action === 'create') {
            if (!field_label || !field_label.trim()) continue;

            const fieldResult = await new sql.Request(transaction)
              .input('id_process', sql.Int, id_process)
              .input('field_label', sql.NVarChar(255), field_label)
              .input('field_type', sql.NVarChar(30), field_type || 'select')
              .input('required', sql.Bit, required ? 1 : 0)
              .input('editable', sql.Bit, editable ? 1 : 0)
              .input('edit_scope', sql.NVarChar(20), editScope)
              .input('config_json', sql.NVarChar(sql.MAX), config_json ?? null)
              .query(`
                INSERT INTO process_form_field
                (id_process_category, field_label, field_type, required, editable, edit_scope, active, config_json)
                OUTPUT INSERTED.id
                VALUES (@id_process, @field_label, @field_type, @required, @editable, COALESCE(@edit_scope, N'anyone'), 1, @config_json)
              `);

            const newFieldId = fieldResult.recordset[0].id;
            await processOptions(newFieldId, options);
            fieldConditionSets.push({
              fieldId: newFieldId,
              condition_option_ids: Array.isArray(condition_option_ids) ? condition_option_ids : [],
            });
            results.formFields.push({ action: 'create', id: newFieldId, success: true });

          } else if (action === 'update' && id) {
            // config_json solo se sobrescribe si viene en el payload (undefined = no tocar),
            // para no borrar la definición de columnas de una tabla al editar otros campos.
            if (config_json !== undefined) {
              await new sql.Request(transaction)
                .input('id', sql.Int, id)
                .input('field_label', sql.NVarChar(255), field_label)
                .input('required', sql.Bit, required ? 1 : 0)
                .input('editable', sql.Bit, editable ? 1 : 0)
                .input('edit_scope', sql.NVarChar(20), editScope)
                .input('config_json', sql.NVarChar(sql.MAX), config_json ?? null)
                .query(`UPDATE process_form_field SET field_label = @field_label, required = @required, editable = @editable, edit_scope = COALESCE(@edit_scope, edit_scope), config_json = @config_json WHERE id = @id`);
            } else {
              await new sql.Request(transaction)
                .input('id', sql.Int, id)
                .input('field_label', sql.NVarChar(255), field_label)
                .input('required', sql.Bit, required ? 1 : 0)
                .input('editable', sql.Bit, editable ? 1 : 0)
                .input('edit_scope', sql.NVarChar(20), editScope)
                .query(`UPDATE process_form_field SET field_label = @field_label, required = @required, editable = @editable, edit_scope = COALESCE(@edit_scope, edit_scope) WHERE id = @id`);
            }

            await processOptions(id, options);
            fieldConditionSets.push({
              fieldId: id,
              condition_option_ids: Array.isArray(condition_option_ids) ? condition_option_ids : [],
            });
            results.formFields.push({ action: 'update', id, success: true });

          } else if (action === 'delete' && id) {
            // Limpiar condiciones que dependían de este campo o de sus opciones
            await new sql.Request(transaction)
              .input('id', sql.Int, id)
              .query(`DELETE FROM field_condition_option WHERE id_option IN (SELECT id FROM process_form_field_option WHERE id_form_field = @id)`);
            await new sql.Request(transaction)
              .input('id', sql.Int, id)
              .query(`DELETE FROM file_condition_option WHERE id_option IN (SELECT id FROM process_form_field_option WHERE id_form_field = @id)`);
            await new sql.Request(transaction)
              .input('id', sql.Int, id)
              .query(`DELETE FROM task_condition_option WHERE id_option IN (SELECT id FROM process_form_field_option WHERE id_form_field = @id)`);
            await new sql.Request(transaction)
              .input('id', sql.Int, id)
              .query(`DELETE FROM field_condition_option WHERE id_form_field = @id`);
            // Soft-delete del campo y de sus opciones
            await new sql.Request(transaction)
              .input('id', sql.Int, id)
              .query(`UPDATE process_form_field_option SET active = 0 WHERE id_form_field = @id`);
            await new sql.Request(transaction)
              .input('id', sql.Int, id)
              .query(`UPDATE process_form_field SET active = 0 WHERE id = @id`);
            results.formFields.push({ action: 'delete', id, success: true });
          }
        }
      }

      // Resuelve un id de opción del payload (negativo = opción nueva creada en esta petición)
      const resolveOptionId = (val) => (val < 0 ? (optionTempToId[val] ?? null) : val);

      // Aplica (reemplaza) el conjunto de condiciones de cada campo procesado
      for (const fc of fieldConditionSets) {
        await new sql.Request(transaction)
          .input('id_form_field', sql.Int, fc.fieldId)
          .query(`DELETE FROM field_condition_option WHERE id_form_field = @id_form_field`);
        for (const raw of fc.condition_option_ids) {
          const optId = resolveOptionId(raw);
          if (!optId) continue;
          await new sql.Request(transaction)
            .input('id_form_field', sql.Int, fc.fieldId)
            .input('id_option', sql.Int, optId)
            .query(`INSERT INTO field_condition_option (id_form_field, id_option) VALUES (@id_form_field, @id_option)`);
        }
      }

      // Aplica (reemplaza) el conjunto de condiciones de cada tarea procesada
      for (const tc of taskConditionSets) {
        await new sql.Request(transaction)
          .input('id_task', sql.Int, tc.taskId)
          .query(`DELETE FROM task_condition_option WHERE id_task = @id_task`);
        for (const raw of tc.condition_option_ids) {
          const optId = resolveOptionId(raw);
          if (!optId) continue;
          await new sql.Request(transaction)
            .input('id_task', sql.Int, tc.taskId)
            .input('id_option', sql.Int, optId)
            .query(`INSERT INTO task_condition_option (id_task, id_option) VALUES (@id_task, @id_option)`);
        }
      }

      // Aplica (reemplaza) el conjunto de condiciones de un archivo
      const replaceFileConditions = async (fileId, conditionOptionIds) => {
        await new sql.Request(transaction)
          .input('id_file', sql.Int, fileId)
          .query(`DELETE FROM file_condition_option WHERE id_file_process_category = @id_file`);
        for (const raw of conditionOptionIds || []) {
          const optId = resolveOptionId(raw);
          if (!optId) continue;
          await new sql.Request(transaction)
            .input('id_file', sql.Int, fileId)
            .input('id_option', sql.Int, optId)
            .query(`INSERT INTO file_condition_option (id_file_process_category, id_option) VALUES (@id_file, @id_option)`);
        }
      };

      // Actualizar archivos requeridos si es necesario
      if (shouldUpdateFiles) {
        for (const file of files) {
          const { id, file_label, required, action, condition_option_ids } = file;

          if (action === 'create') {
            if (!file_label || !file_label.trim()) {
              continue; // Saltar archivos sin etiqueta
            }

            const fileResult = await new sql.Request(transaction)
              .input('id_process', sql.Int, id_process)
              .input('file_label', sql.NVarChar(255), file_label)
              .input('required', sql.Bit, required ? 1 : 0)
              .query(`
                INSERT INTO file_process_category
                (id_process_category, file_label, required, active)
                OUTPUT INSERTED.id
                VALUES (@id_process, @file_label, @required, 1)
              `);

            const newFileId = fileResult.recordset[0].id;
            await replaceFileConditions(newFileId, condition_option_ids);
            results.files.push({ action: 'create', id: newFileId, success: true });

          } else if (action === 'update' && id) {
            await new sql.Request(transaction)
              .input('id', sql.Int, id)
              .input('file_label', sql.NVarChar(255), file_label)
              .input('required', sql.Bit, required ? 1 : 0)
              .query(`UPDATE file_process_category SET file_label = @file_label, required = @required WHERE id = @id`);

            await replaceFileConditions(id, condition_option_ids);
            results.files.push({ action: 'update', id, success: true });

          } else if (action === 'delete' && id) {
            await new sql.Request(transaction)
              .input('id', sql.Int, id)
              .query(`DELETE FROM file_condition_option WHERE id_file_process_category = @id`);
            await new sql.Request(transaction)
              .input('id', sql.Int, id)
              .query(`UPDATE file_process_category SET active = 0 WHERE id = @id`);
            results.files.push({ action: 'delete', id, success: true });
          }
        }
      }

      await transaction.commit();
      await logFlowChange(
        Number(id_process),
        guard.email,
        'edición',
        [shouldUpdateProcess && 'datos del flujo', Array.isArray(tasks) && 'tareas', Array.isArray(files) && 'archivos', Array.isArray(formFields) && 'campos'].filter(Boolean).join(', ') || 'sin cambios'
      );

      // Construir mensaje de respuesta
      const messages = [];
      if (shouldUpdateProcess) {
        messages.push('Proceso actualizado correctamente');
      }
      if (shouldUpdateTasks && results.tasks.length > 0) {
        messages.push(`${results.tasks.length} tarea(s) procesada(s) correctamente`);
      }
      if (shouldUpdateFiles && results.files.length > 0) {
        messages.push(`${results.files.length} archivo(s) procesado(s) correctamente`);
      }
      if (shouldUpdateFormFields && results.formFields.length > 0) {
        messages.push(`${results.formFields.length} campo(s) procesado(s) correctamente`);
      }

      return new Response(
        JSON.stringify({
          success: true,
          message: messages.join('. '),
          results,
          updated: {
            process: shouldUpdateProcess,
            tasks: shouldUpdateTasks,
            files: shouldUpdateFiles,
            formFields: shouldUpdateFormFields
          }
        }),
        { status: 200 }
      );

    } catch (dbError) {
      await transaction.rollback();
      console.error('Error en transacción:', dbError);
      return new Response(
        JSON.stringify({
          error: 'Error al actualizar',
          details: dbError.message,
        }),
        { status: 500 }
      );
    }

  } catch (err) {
    console.error('Error general:', err);
    return new Response(
      JSON.stringify({
        error: 'Error del servidor',
        details: err.message,
      }),
      { status: 500 }
    );
  }
}
