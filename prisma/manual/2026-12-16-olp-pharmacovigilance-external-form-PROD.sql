-- PROD (KRONOSDB) — OneLATAM Pharma pharmacovigilance public form.
-- Creates the external workflow "Reporte de Evento Adverso (web)" for company ONELATAMPHARMA,
-- in its own "Farmacovigilancia" category, so /formulario-externo/<id> creates requests for it.
-- The form is COPIED from the Farmalogica pharmacovigilance process (same fields, options and
-- field conditions as today), so the three companies keep the same form.
-- If the pharmacovigilance module is installed (category_request.module_key exists), the new
-- category is marked and the pilot user gets the module subprocesses for OneLATAM Pharma.
-- Idempotent by company + category name + process name. In TEST the process already exists (257).

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

DECLARE @company INT = (
  SELECT TOP 1 id_company FROM dbo.company
  WHERE company LIKE N'ONELATAMPHARMA%'
  ORDER BY id_company
);
IF @company IS NULL THROW 53150, N'ONELATAMPHARMA company not found.', 1;

DECLARE @pilot NVARCHAR(64) = (
  SELECT TOP 1 id FROM dbo.[user]
  WHERE LOWER(email) = N'juan.fonseca@gsslatam.com' AND isActive = 1
);
IF @pilot IS NULL THROW 53151, N'Pilot assignee user not found.', 1;

DECLARE @processName NVARCHAR(200) = N'Reporte de Evento Adverso (web)';
DECLARE @description NVARCHAR(400) = N'Formulario público de farmacovigilancia (One Latam Pharma). Cada envío crea una solicitud en SynerLink.';

-- Source form: the Farmalogica external pharmacovigilance process.
DECLARE @source INT = (
  SELECT TOP 1 pc.id
  FROM dbo.process_category pc
  INNER JOIN dbo.category_request cr ON cr.id = pc.id_category_request
  INNER JOIN dbo.company_category_request ccr ON ccr.id_category_request = cr.id
  INNER JOIN dbo.company c ON c.id_company = ccr.id_company
  WHERE c.company LIKE N'FARMALOGICA%'
    AND cr.category = N'Farmacovigilancia'
    AND pc.process = @processName
    AND pc.is_external = 1
  ORDER BY pc.id
);
IF @source IS NULL THROW 53152, N'Source Farmalogica pharmacovigilance process not found.', 1;

-- System user used as createdby on public submits (already created by the 2026-12-11 script).
IF NOT EXISTS (SELECT 1 FROM dbo.[user] WHERE id = N'cext000000000000000000000')
  THROW 53153, N'System user "Portal Externo" not found: run 2026-12-11-farmacovigilancia-external-form first.', 1;

-- Category dedicated to OneLATAM Pharma.
DECLARE @cat INT = (
  SELECT TOP 1 cr.id
  FROM dbo.category_request cr
  INNER JOIN dbo.company_category_request ccr
    ON ccr.id_category_request = cr.id AND ccr.id_company = @company
  WHERE cr.category = N'Farmacovigilancia'
  ORDER BY cr.id
);
IF @cat IS NULL
BEGIN
  INSERT INTO dbo.category_request (category, active) VALUES (N'Farmacovigilancia', 1);
  SET @cat = SCOPE_IDENTITY();
  INSERT INTO dbo.company_category_request (id_company, id_category_request) VALUES (@company, @cat);
END

DECLARE @proc INT = (
  SELECT TOP 1 id FROM dbo.process_category
  WHERE id_category_request = @cat AND process = @processName
  ORDER BY id
);
IF @proc IS NULL
BEGIN
  INSERT INTO dbo.process_category (process, id_category_request, assigned, description, active, id_status, cost_center, is_external)
  VALUES (@processName, @cat, @pilot, @description, 1, 6, NULL, 1);
  SET @proc = SCOPE_IDENTITY();
END
ELSE
BEGIN
  UPDATE dbo.process_category
     SET active = 1, is_external = 1, assigned = @pilot, description = @description
   WHERE id = @proc;
END

IF NOT EXISTS (SELECT 1 FROM dbo.user_process_category_request_general WHERE id_process_category = @proc AND id_user = @pilot)
  INSERT INTO dbo.user_process_category_request_general (id_process_category, id_user) VALUES (@proc, @pilot);

DECLARE @task INT = (
  SELECT TOP 1 id FROM dbo.task_process_category
  WHERE id_process_category = @proc AND task = N'Gestionar reporte de farmacovigilancia'
  ORDER BY id
);
IF @task IS NULL
BEGIN
  INSERT INTO dbo.task_process_category (
    task, id_process_category, active, cost, cost_center, is_sequential, display_order,
    is_authorization, type_authorization, id_linked_process, task_kind, closes_request
  )
  VALUES (N'Gestionar reporte de farmacovigilancia', @proc, 1, 0, NULL, 1, 0, 0, NULL, NULL, N'normal', 1);
  SET @task = SCOPE_IDENTITY();
END

IF NOT EXISTS (SELECT 1 FROM dbo.user_task_request_general WHERE id_task = @task AND id_user = @pilot)
  INSERT INTO dbo.user_task_request_general (id_task, id_user) VALUES (@task, @pilot);

-- Copy the form only when the new process has no fields yet.
IF NOT EXISTS (SELECT 1 FROM dbo.process_form_field WHERE id_process_category = @proc)
BEGIN
  DECLARE @fieldMap TABLE (source_id INT PRIMARY KEY, new_id INT NOT NULL);
  DECLARE @optionMap TABLE (source_id INT PRIMARY KEY, new_id INT NOT NULL);

  MERGE dbo.process_form_field AS t
  USING (
    SELECT id, field_label, field_type, required, display_order, editable, config_json
    FROM dbo.process_form_field
    WHERE id_process_category = @source AND active = 1
  ) AS s
  ON 1 = 0
  WHEN NOT MATCHED THEN
    INSERT (id_process_category, field_label, field_type, required, active, display_order, editable, config_json)
    VALUES (@proc, s.field_label, s.field_type, s.required, 1, s.display_order, s.editable, s.config_json)
  OUTPUT s.id, inserted.id INTO @fieldMap (source_id, new_id);

  MERGE dbo.process_form_field_option AS t
  USING (
    SELECT o.id, m.new_id AS id_form_field, o.option_label, o.display_order
    FROM dbo.process_form_field_option o
    INNER JOIN @fieldMap m ON m.source_id = o.id_form_field
    WHERE o.active = 1
  ) AS s
  ON 1 = 0
  WHEN NOT MATCHED THEN
    INSERT (id_form_field, option_label, active, display_order)
    VALUES (s.id_form_field, s.option_label, 1, s.display_order)
  OUTPUT s.id, inserted.id INTO @optionMap (source_id, new_id);

  INSERT INTO dbo.field_condition_option (id_form_field, id_option)
  SELECT fm.new_id, om.new_id
  FROM dbo.field_condition_option c
  INNER JOIN @fieldMap fm ON fm.source_id = c.id_form_field
  INNER JOIN @optionMap om ON om.source_id = c.id_option;
END

DECLARE @fields INT = (SELECT COUNT(*) FROM dbo.process_form_field WHERE id_process_category = @proc AND active = 1);
DECLARE @sourceFields INT = (SELECT COUNT(*) FROM dbo.process_form_field WHERE id_process_category = @source AND active = 1);
DECLARE @tasks INT = (SELECT COUNT(*) FROM dbo.task_process_category WHERE id_process_category = @proc AND active = 1);
IF @fields < 10 OR @fields <> @sourceFields OR @tasks < 1
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53154, N'Validation failed: OneLATAM Pharma pharmacovigilance form incomplete.', 1;
END

-- Pharmacovigilance module (2026-12-15-pharmacovigilance-module): mark and grant, when installed.
IF COL_LENGTH('dbo.category_request', 'module_key') IS NOT NULL
BEGIN
  EXEC sp_executesql N'UPDATE dbo.category_request SET module_key = N''pharmacovigilance'' WHERE id = @cat;', N'@cat INT', @cat = @cat;

  INSERT INTO dbo.subprocess_user_company (id_subprocess, id_company_user)
  SELECT s.id_subprocess, cu.id_company_user
  FROM dbo.subprocess s
  CROSS JOIN dbo.company_user cu
  WHERE s.subprocess_url IN (N'/process/request-general/pharmacovigilance', N'/process/request-general/pharmacovigilance/manage')
    AND cu.id_user = @pilot
    AND cu.id_company = @company
    AND NOT EXISTS (
      SELECT 1 FROM dbo.subprocess_user_company x
      WHERE x.id_subprocess = s.id_subprocess AND x.id_company_user = cu.id_company_user
    );
END

COMMIT TRANSACTION;

SELECT @proc AS process_id,
       @cat AS category_id,
       @company AS company_id,
       @fields AS field_count,
       @tasks AS task_count,
       CONCAT(N'https://groupsharedservices.farmalogica.com:8445/formulario-externo/', CAST(@proc AS nvarchar(20))) AS public_url;
