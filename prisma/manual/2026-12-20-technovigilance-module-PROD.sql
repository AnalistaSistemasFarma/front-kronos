-- PROD (KRONOSDB).
-- Technovigilance module (events and incidents with medical devices), separate from pharmacovigilance:
--   1. Category «Tecnovigilancia» for ONELATAMPHARMA marked with module_key = 'technovigilance'.
--   2. External process «Reporte de Evento o Incidente con Dispositivo Médico (web)» with the form of the
--      One Latam Pharma website (device report), its closing task and the OLP owner (Daniel Quiroga).
--   3. Subprocesses /process/request-general/technovigilance (hub card) and /technovigilance/manage (marker).
--   4. Grants for the OLP owner and the pilot user.
--   5. pharmacovigilance_email_template.module_key (NULL = both programs) + two technovigilance templates.
-- Requires 2026-12-15-pharmacovigilance-module-PROD.sql and 2026-12-16-pharmacovigilance-cases-PROD.sql. Idempotent.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

IF COL_LENGTH('dbo.category_request', 'module_key') IS NULL
  THROW 53190, N'Run 2026-12-15-pharmacovigilance-module-PROD.sql first (category_request.module_key is missing).', 1;
IF OBJECT_ID(N'dbo.pharmacovigilance_email_template', N'U') IS NULL
  THROW 53191, N'Run 2026-12-16-pharmacovigilance-cases-PROD.sql first (pharmacovigilance_email_template is missing).', 1;

IF (SELECT COUNT(*) FROM dbo.company WHERE company = N'ONELATAMPHARMA') <> 1
  THROW 53192, N'ONELATAMPHARMA company not found or not unique.', 1;
DECLARE @company INT = (SELECT id_company FROM dbo.company WHERE company = N'ONELATAMPHARMA');

DECLARE @pilot NVARCHAR(1000) = (SELECT TOP 1 id FROM dbo.[user] WHERE LOWER(email) = N'juan.fonseca@gsslatam.com' AND isActive = 1);
IF @pilot IS NULL THROW 53193, N'Pilot user not found.', 1;

-- Owner: Daniel Quiroga (OLP technovigilance assignee), falling back to company contact or pilot.
DECLARE @owner NVARCHAR(1000) = (
  SELECT TOP 1 id FROM dbo.[user]
  WHERE LOWER(email) = N'daniel.quiroga@gsslatam.com' AND isActive = 1
);
IF @owner IS NULL AND OBJECT_ID(N'dbo.pharmacovigilance_company_contact', N'U') IS NOT NULL
  EXEC sp_executesql
    N'SELECT @o = pcc.id_user FROM dbo.pharmacovigilance_company_contact pcc INNER JOIN dbo.[user] u ON u.id = pcc.id_user AND u.isActive = 1 WHERE pcc.id_company = @c;',
    N'@c INT, @o NVARCHAR(1000) OUTPUT', @c = @company, @o = @owner OUTPUT;
SET @owner = COALESCE(@owner, @pilot);

IF NOT EXISTS (SELECT 1 FROM dbo.[user] WHERE id = N'cext000000000000000000000')
  THROW 53194, N'System user «Portal Externo» not found: run 2026-12-16-olp-farmacovigilancia-external-form-PROD.sql first.', 1;

-- 1. Category
DECLARE @cat INT = (
  SELECT TOP 1 cr.id FROM dbo.category_request cr
  INNER JOIN dbo.company_category_request ccr ON ccr.id_category_request = cr.id AND ccr.id_company = @company
  WHERE cr.category = N'Tecnovigilancia' ORDER BY cr.id
);
IF @cat IS NULL
BEGIN
  INSERT INTO dbo.category_request (category, active) VALUES (N'Tecnovigilancia', 1);
  SET @cat = SCOPE_IDENTITY();
  INSERT INTO dbo.company_category_request (id_company, id_category_request) VALUES (@company, @cat);
END
EXEC sp_executesql N'UPDATE dbo.category_request SET module_key = N''technovigilance'', active = 1 WHERE id = @cat;', N'@cat INT', @cat = @cat;

-- 2. Process and task
DECLARE @processName NVARCHAR(200) = N'Reporte de Evento o Incidente con Dispositivo Médico (web)';
DECLARE @description NVARCHAR(400) = N'Formulario público de tecnovigilancia (One Latam Pharma). Cada envío crea una solicitud en SynerLink.';
DECLARE @proc INT = (SELECT TOP 1 id FROM dbo.process_category WHERE id_category_request = @cat AND process = @processName ORDER BY id);
IF @proc IS NULL
BEGIN
  INSERT INTO dbo.process_category (process, id_category_request, assigned, description, active, id_status, cost_center, is_external)
  VALUES (@processName, @cat, @owner, @description, 1, 6, NULL, 1);
  SET @proc = SCOPE_IDENTITY();
END
ELSE
  UPDATE dbo.process_category SET active = 1, is_external = 1, assigned = @owner, description = @description WHERE id = @proc;

IF NOT EXISTS (SELECT 1 FROM dbo.user_process_category_request_general WHERE id_process_category = @proc AND id_user = @owner)
  INSERT INTO dbo.user_process_category_request_general (id_process_category, id_user) VALUES (@proc, @owner);

DECLARE @task INT = (SELECT TOP 1 id FROM dbo.task_process_category WHERE id_process_category = @proc AND task = N'Gestionar reporte de tecnovigilancia' ORDER BY id);
IF @task IS NULL
BEGIN
  INSERT INTO dbo.task_process_category (
    task, id_process_category, active, cost, cost_center, is_sequential, display_order,
    is_authorization, type_authorization, id_linked_process, task_kind, closes_request
  )
  VALUES (N'Gestionar reporte de tecnovigilancia', @proc, 1, 0, NULL, 1, 0, 0, NULL, NULL, N'normal', 1);
  SET @task = SCOPE_IDENTITY();
END
IF NOT EXISTS (SELECT 1 FROM dbo.user_task_request_general WHERE id_task = @task AND id_user = @owner)
  INSERT INTO dbo.user_task_request_general (id_task, id_user) VALUES (@task, @owner);

-- 3. Form (same sections as the One Latam Pharma website, device report). Only when the process has no fields.
IF NOT EXISTS (SELECT 1 FROM dbo.process_form_field WHERE id_process_category = @proc)
BEGIN
  DECLARE @f INT, @yes INT, @o INT, @order INT = 0;

  -- Initial classification by the reporter (preliminary; the OLP team confirms it).
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Clasificación inicial del reporte', N'select', 1, 1, @order, 0); SET @f = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES
    (@f, N'Evento serio', 1, 0), (@f, N'Evento no serio', 1, 1), (@f, N'Incidente serio', 1, 2),
    (@f, N'Incidente no serio', 1, 3), (@f, N'Pendiente por clasificar', 1, 4);

  -- Origin (country + municipality reuse the smart municipality search of the public form).
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'País', N'select', 1, 1, @order, 0); SET @f = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES
    (@f, N'Bolivia', 1, 0), (@f, N'Chile', 1, 1), (@f, N'Costa Rica', 1, 2), (@f, N'Colombia', 1, 3), (@f, N'Ecuador', 1, 4),
    (@f, N'El Salvador', 1, 5), (@f, N'Guatemala', 1, 6), (@f, N'Honduras', 1, 7), (@f, N'México', 1, 8), (@f, N'Nicaragua', 1, 9),
    (@f, N'Panamá', 1, 10), (@f, N'Perú', 1, 11), (@f, N'Uruguay', 1, 12), (@f, N'Venezuela', 1, 13), (@f, N'Otro', 1, 14);
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Municipio / ciudad', N'text', 1, 1, @order, 0); SET @order += 1;

  -- Reporter
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable) VALUES
    (@proc, N'Nombre completo del reportante', N'text', 1, 1, @order, 0),
    (@proc, N'Correo electrónico del reportante', N'text', 1, 1, @order + 1, 0),
    (@proc, N'Teléfono del reportante', N'text', 1, 1, @order + 2, 0),
    (@proc, N'Cargo o profesión', N'text', 0, 1, @order + 3, 0);
  SET @order += 4;

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'¿Hace parte de un distribuidor?', N'select', 1, 1, @order, 0); SET @f = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@f, N'Sí', 1, 0); SET @yes = SCOPE_IDENTITY();
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@f, N'No', 1, 1);
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Identificación del tercero involucrado', N'text', 1, 1, @order, 0); SET @o = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.field_condition_option (id_form_field, id_option) VALUES (@o, @yes);
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Acta de recepción y número correspondiente', N'text', 1, 1, @order, 0); SET @o = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.field_condition_option (id_form_field, id_option) VALUES (@o, @yes);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'¿Hace parte de una institución?', N'select', 1, 1, @order, 0); SET @f = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@f, N'Sí', 1, 0); SET @yes = SCOPE_IDENTITY();
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@f, N'No', 1, 1);
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Institución', N'text', 1, 1, @order, 0); SET @o = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.field_condition_option (id_form_field, id_option) VALUES (@o, @yes);
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Nivel de la institución', N'select', 1, 1, @order, 0); SET @o = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@o, N'Bajo', 1, 0), (@o, N'Medio', 1, 1), (@o, N'Alto', 1, 2);
  INSERT INTO dbo.field_condition_option (id_form_field, id_option) VALUES (@o, @yes);
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Dirección de la institución', N'text', 1, 1, @order, 0); SET @o = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.field_condition_option (id_form_field, id_option) VALUES (@o, @yes);

  -- Case
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable) VALUES
    (@proc, N'Descripción detallada del evento o incidente', N'textarea', 1, 1, @order, 0);
  SET @order += 1;
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Desenlace del paciente', N'select', 1, 1, @order, 0); SET @f = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES
    (@f, N'Enfermedad o daño que amenace la vida', 1, 0),
    (@f, N'Daño de una función o estructura corporal', 1, 1),
    (@f, N'Necesidad de intervención médica o quirúrgica para prevenir un daño permanente', 1, 2),
    (@f, N'Incapacidad permanente parcial', 1, 3),
    (@f, N'Hospitalización o prolongación de la hospitalización', 1, 4),
    (@f, N'Malformación congénita', 1, 5),
    (@f, N'Ninguno de los anteriores', 1, 6);
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable) VALUES
    (@proc, N'Desenlace del evento o incidente', N'textarea', 1, 1, @order, 0),
    (@proc, N'Acciones correctivas y preventivas tomadas', N'textarea', 1, 1, @order + 1, 0),
    (@proc, N'Fecha de aparición', N'date', 1, 1, @order + 2, 0),
    (@proc, N'Fecha de finalización del evento', N'date', 0, 1, @order + 3, 0);
  SET @order += 4;
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'¿El evento aún se manifiesta?', N'select', 0, 1, @order, 0); SET @f = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@f, N'Sí', 1, 0), (@f, N'No', 1, 1);

  -- Medical device
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable) VALUES
    (@proc, N'Nombre del producto (dispositivo médico)', N'text', 1, 1, @order, 0),
    (@proc, N'Fabricante', N'text', 1, 1, @order + 1, 0),
    (@proc, N'Número de lote', N'text', 1, 1, @order + 2, 0),
    (@proc, N'Registro sanitario o autorización correspondiente', N'text', 1, 1, @order + 3, 0),
    (@proc, N'Serial del dispositivo', N'text', 0, 1, @order + 4, 0),
    (@proc, N'Modelo o referencia', N'text', 0, 1, @order + 5, 0),
    (@proc, N'Versión del software', N'text', 0, 1, @order + 6, 0),
    (@proc, N'UDI u otro código de identificación', N'text', 0, 1, @order + 7, 0),
    (@proc, N'Fecha de vencimiento del dispositivo', N'date', 0, 1, @order + 8, 0),
    (@proc, N'Posición de colocación del dispositivo', N'text', 0, 1, @order + 9, 0),
    (@proc, N'Fecha de colocación o empleo', N'date', 0, 1, @order + 10, 0),
    (@proc, N'Fecha de retiro o finalización de uso', N'date', 0, 1, @order + 11, 0);
  SET @order += 12;

  -- Patient (no identifying data: initials, age and sex, as the INVIMA asks)
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable) VALUES
    (@proc, N'Iniciales del paciente', N'text', 1, 1, @order, 0),
    (@proc, N'Edad', N'text', 1, 1, @order + 1, 0),
    (@proc, N'Estatura (cm)', N'number', 0, 1, @order + 2, 0),
    (@proc, N'Peso (kg)', N'number', 0, 1, @order + 3, 0);
  SET @order += 4;
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Sexo', N'select', 1, 1, @order, 0); SET @f = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES
    (@f, N'Masculino', 1, 0), (@f, N'Femenino', 1, 1), (@f, N'Intersexual', 1, 2), (@f, N'Sin información', 1, 3);
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Diagnóstico principal', N'textarea', 1, 1, @order, 0); SET @order += 1;

  -- Evidence and INVIMA
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'¿El caso fue reportado ante el INVIMA?', N'select', 0, 1, @order, 0); SET @f = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@f, N'Sí', 1, 0); SET @yes = SCOPE_IDENTITY();
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@f, N'No', 1, 1), (@f, N'No sabe', 1, 2);
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Número de reporte INVIMA', N'text', 0, 1, @order, 0); SET @o = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.field_condition_option (id_form_field, id_option) VALUES (@o, @yes);
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Observaciones adicionales', N'textarea', 0, 1, @order, 0); SET @order += 1;

  -- Consent
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Autorizo el tratamiento de mis datos personales según la Política de Protección de Datos', N'select', 1, 1, @order, 0);
  SET @f = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@f, N'Sí, autorizo', 1, 0);
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Declaro que la información suministrada es veraz', N'select', 1, 1, @order, 0);
  SET @f = SCOPE_IDENTITY(); SET @order += 1;
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@f, N'Sí, lo declaro', 1, 0);
END

-- 4. Subprocesses and grants
DECLARE @requestsProcess INT = (SELECT TOP 1 id_process FROM dbo.[process] WHERE process = N'Solicitudes' ORDER BY id_process);
IF @requestsProcess IS NULL THROW 53195, N'Process "Solicitudes" not found.', 1;

IF NOT EXISTS (SELECT 1 FROM dbo.subprocess WHERE subprocess_url IN (N'/process/request-general/technovigilance', N'process/request-general/technovigilance'))
  INSERT INTO dbo.subprocess (subprocess, id_process, subprocess_url)
  VALUES (N'Solicitudes Tecnovigilancia', @requestsProcess, N'/process/request-general/technovigilance');
IF NOT EXISTS (SELECT 1 FROM dbo.subprocess WHERE subprocess_url IN (N'/process/request-general/technovigilance/manage', N'process/request-general/technovigilance/manage'))
  INSERT INTO dbo.subprocess (subprocess, id_process, subprocess_url)
  VALUES (N'Gestionar tecnovigilancia', @requestsProcess, N'/process/request-general/technovigilance/manage');

DECLARE @grantees TABLE (id_user NVARCHAR(1000) PRIMARY KEY);
INSERT INTO @grantees (id_user) SELECT DISTINCT x FROM (VALUES (@owner), (@pilot)) v(x);

INSERT INTO dbo.company_user (id_company, id_user)
SELECT @company, g.id_user FROM @grantees g
WHERE NOT EXISTS (SELECT 1 FROM dbo.company_user cu WHERE cu.id_company = @company AND cu.id_user = g.id_user);

INSERT INTO dbo.subprocess_user_company (id_subprocess, id_company_user)
SELECT s.id_subprocess, cu.id_company_user
FROM @grantees g
INNER JOIN dbo.company_user cu ON cu.id_user = g.id_user AND cu.id_company = @company
CROSS JOIN dbo.subprocess s
WHERE s.subprocess_url IN (N'/process/request-general/technovigilance', N'/process/request-general/technovigilance/manage')
  AND NOT EXISTS (SELECT 1 FROM dbo.subprocess_user_company x WHERE x.id_subprocess = s.id_subprocess AND x.id_company_user = cu.id_company_user);

-- 5. Templates per program (NULL = both). Existing templates stay shared.
IF COL_LENGTH('dbo.pharmacovigilance_email_template', 'module_key') IS NULL
  EXEC (N'ALTER TABLE dbo.pharmacovigilance_email_template ADD module_key NVARCHAR(50) NULL;');

EXEC (N'
IF NOT EXISTS (SELECT 1 FROM dbo.pharmacovigilance_email_template WHERE module_key = N''technovigilance'')
  INSERT INTO dbo.pharmacovigilance_email_template (id_company, name, subject, body, status_key, display_order, module_key) VALUES
  (NULL, N''Acuse de recibo (tecnovigilancia)'', N''Hemos recibido su reporte de tecnovigilancia {{radicado}}'',
   N''Estimado(a) {{reportante}}:

Hemos recibido su reporte de tecnovigilancia sobre el dispositivo **{{medicamento}}** con el radicado **{{radicado}}** el {{fecha_recepcion}}.

Nuestro equipo lo revisará y le informará por este medio cualquier novedad. Si el equipo médico o el dispositivo presentó una falla, conserve el producto y, si puede, envíenos un video corto que la muestre.

Cordialmente,
{{responsable}}
Tecnovigilancia · {{empresa}}'', N''in_review'', 0, N''technovigilance''),
  (NULL, N''Solicitud de información adicional (tecnovigilancia)'', N''Información adicional para su reporte {{radicado}}'',
   N''Estimado(a) {{reportante}}:

Para continuar con el análisis del reporte **{{radicado}}** necesitamos la siguiente información del dispositivo:

- Serial, modelo o referencia
- Fotografías o video de la falla

Puede responder a este correo con los datos o los soportes.

Cordialmente,
{{responsable}}
Tecnovigilancia · {{empresa}}'', N''info_requested'', 1, N''technovigilance'');
');

DECLARE @fields INT = (SELECT COUNT(*) FROM dbo.process_form_field WHERE id_process_category = @proc AND active = 1);
DECLARE @tasks INT = (SELECT COUNT(*) FROM dbo.task_process_category WHERE id_process_category = @proc AND active = 1);
IF @fields < 40 OR @tasks < 1
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53196, N'Validation failed: technovigilance form incomplete.', 1;
END

COMMIT TRANSACTION;

SELECT @proc AS process_id, @cat AS category_id, @company AS company_id, @fields AS field_count, @tasks AS task_count,
       CONCAT(N'/formulario-externo/', CAST(@proc AS NVARCHAR(20))) AS public_path;

SELECT s.subprocess, s.subprocess_url, u.email
FROM dbo.subprocess s
LEFT JOIN dbo.subprocess_user_company suc ON suc.id_subprocess = s.id_subprocess
LEFT JOIN dbo.company_user cu ON cu.id_company_user = suc.id_company_user
LEFT JOIN dbo.[user] u ON u.id = cu.id_user
WHERE s.subprocess_url LIKE N'%/request-general/technovigilance%'
ORDER BY s.subprocess, u.email;
