-- TEST only (KRONOSDB_PRUEBAS) — ONELATAMPHARMA pharmacovigilance public form.
-- Creates an external workflow so /formulario-externo/<id> creates requests_general
-- for company ONELATAMPHARMA (id_company = 3).
-- Idempotent by process name + OLP-only Farmacovigilancia category.
-- Clones form fields/options from an existing "Reporte de Evento Adverso (web)" process
-- (Farmalogica or Ryan) so OLP gets the same catalog.
-- Also sets module_key = pharmacovigilance and grants the pilot user the module subprocesses.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

DECLARE @company INT = (
  SELECT TOP 1 id_company FROM dbo.company
  WHERE company = N'ONELATAMPHARMA'
  ORDER BY id_company
);
IF @company IS NULL THROW 53160, N'ONELATAMPHARMA company not found in testing.', 1;

DECLARE @juan NVARCHAR(64) = (
  SELECT TOP 1 id FROM dbo.[user]
  WHERE LOWER(email) = N'juan.fonseca@gsslatam.com' AND isActive = 1
);
IF @juan IS NULL THROW 53161, N'Juan Fonseca user not found (pilot assignee).', 1;

DECLARE @portal NVARCHAR(64) = N'cext000000000000000000000';
IF NOT EXISTS (SELECT 1 FROM dbo.[user] WHERE id = @portal)
BEGIN
  INSERT INTO dbo.[user] (id, name, email, emailVerified, image, password, createdAt, isActive, role)
  VALUES (
    @portal,
    N'Portal Externo',
    N'portal.externo@gsslatam.com',
    NULL,
    NULL,
    NULL,
    SYSUTCDATETIME(),
    1,
    N'user'
  );
END

-- Category dedicated to OLP only (do not reuse Farmalogica/Ryan Farmacovigilancia).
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

IF COL_LENGTH('dbo.category_request', 'module_key') IS NOT NULL
  UPDATE dbo.category_request SET module_key = N'pharmacovigilance' WHERE id = @cat;

DECLARE @processName NVARCHAR(200) = N'Reporte de Evento Adverso (web)';
DECLARE @proc INT = (
  SELECT TOP 1 id FROM dbo.process_category
  WHERE id_category_request = @cat AND process = @processName
  ORDER BY id
);

IF @proc IS NULL
BEGIN
  INSERT INTO dbo.process_category (
    process, id_category_request, assigned, description, active, id_status, cost_center, is_external
  )
  VALUES (
    @processName,
    @cat,
    @juan,
    N'Formulario público de farmacovigilancia (One Latam Pharma). Cada envío crea una solicitud en SynerLink.',
    1,
    6,
    NULL,
    1
  );
  SET @proc = SCOPE_IDENTITY();
END
ELSE
BEGIN
  UPDATE dbo.process_category
     SET active = 1,
         is_external = 1,
         assigned = @juan,
         id_category_request = @cat,
         process = @processName,
         description = N'Formulario público de farmacovigilancia (One Latam Pharma). Cada envío crea una solicitud en SynerLink.'
   WHERE id = @proc;
END

IF NOT EXISTS (
  SELECT 1 FROM dbo.user_process_category_request_general
  WHERE id_process_category = @proc AND id_user = @juan
)
  INSERT INTO dbo.user_process_category_request_general (id_process_category, id_user)
  VALUES (@proc, @juan);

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
  VALUES (
    N'Gestionar reporte de farmacovigilancia', @proc, 1, 0, NULL, 1, 0,
    0, NULL, NULL, N'normal', 1
  );
  SET @task = SCOPE_IDENTITY();
END
ELSE
BEGIN
  UPDATE dbo.task_process_category
     SET active = 1, closes_request = 1, is_sequential = 1, display_order = 0
   WHERE id = @task;
END

IF NOT EXISTS (SELECT 1 FROM dbo.user_task_request_general WHERE id_task = @task AND id_user = @juan)
  INSERT INTO dbo.user_task_request_general (id_task, id_user) VALUES (@task, @juan);

-- Clone fields + options from an existing pharmacovigilance web process (prefer Farmalogica).
DECLARE @sourceProc INT = (
  SELECT TOP 1 pc.id
  FROM dbo.process_category pc
  INNER JOIN dbo.category_request cr ON cr.id = pc.id_category_request
  INNER JOIN dbo.company_category_request ccr ON ccr.id_category_request = cr.id
  INNER JOIN dbo.company c ON c.id_company = ccr.id_company
  WHERE pc.process = @processName
    AND pc.id <> @proc
    AND EXISTS (SELECT 1 FROM dbo.process_form_field f WHERE f.id_process_category = pc.id)
  ORDER BY CASE WHEN c.company LIKE N'FARMALOGICA%' THEN 0 ELSE 1 END, pc.id
);

IF @sourceProc IS NULL
  THROW 53162, N'No source pharmacovigilance process with fields found to clone.', 1;

IF NOT EXISTS (SELECT 1 FROM dbo.process_form_field WHERE id_process_category = @proc)
BEGIN
  DECLARE @srcField INT, @newField INT;
  DECLARE field_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT id FROM dbo.process_form_field
    WHERE id_process_category = @sourceProc
    ORDER BY display_order, id;
  OPEN field_cursor;
  FETCH NEXT FROM field_cursor INTO @srcField;

  WHILE @@FETCH_STATUS = 0
  BEGIN
    INSERT INTO dbo.process_form_field (
      id_process_category, field_label, field_type, required, active, display_order, config_json, editable
    )
    SELECT @proc, field_label, field_type, required, active, display_order, config_json, editable
      FROM dbo.process_form_field
     WHERE id = @srcField;
    SET @newField = SCOPE_IDENTITY();

    INSERT INTO dbo.process_form_field_option (
      id_form_field, option_label, active, display_order, id_request_type, id_request_subtype
    )
    SELECT @newField, option_label, active, display_order, id_request_type, id_request_subtype
      FROM dbo.process_form_field_option
     WHERE id_form_field = @srcField;

    FETCH NEXT FROM field_cursor INTO @srcField;
  END

  CLOSE field_cursor;
  DEALLOCATE field_cursor;
END

-- Pilot grant for module subprocesses in OLP (subprocesses already exist from the module script).
INSERT INTO dbo.subprocess_user_company (id_subprocess, id_company_user)
SELECT s.id_subprocess, cu.id_company_user
  FROM dbo.subprocess s
 CROSS JOIN dbo.company_user cu
 INNER JOIN dbo.[user] u ON u.id = cu.id_user
 WHERE s.subprocess_url IN (
   N'/process/request-general/pharmacovigilance',
   N'/process/request-general/pharmacovigilance/manage'
 )
   AND LOWER(LTRIM(RTRIM(u.email))) = N'juan.fonseca@gsslatam.com'
   AND cu.id_company = @company
   AND NOT EXISTS (
     SELECT 1 FROM dbo.subprocess_user_company x
      WHERE x.id_subprocess = s.id_subprocess AND x.id_company_user = cu.id_company_user
   );

-- Formal display order and narrative fields as textarea.
UPDATE dbo.process_form_field SET display_order = CASE field_label
  WHEN N'País' THEN 0
  WHEN N'Municipio / distrito / comuna' THEN 1
  WHEN N'Iniciales del paciente' THEN 2
  WHEN N'Edad' THEN 3
  WHEN N'Peso (kg)' THEN 4
  WHEN N'Talla (cm)' THEN 5
  WHEN N'Grupo etario' THEN 6
  WHEN N'Sexo' THEN 7
  WHEN N'¿Está embarazada?' THEN 8
  WHEN N'Descripción del evento' THEN 9
  WHEN N'Fecha del evento' THEN 10
  WHEN N'Resultado del evento' THEN 11
  WHEN N'¿Es un evento serio?' THEN 12
  WHEN N'Nombre del medicamento' THEN 13
  WHEN N'Indicación terapéutica' THEN 14
  WHEN N'Dosis' THEN 15
  WHEN N'Frecuencia' THEN 16
  WHEN N'Fecha de inicio del tratamiento' THEN 17
  WHEN N'Fecha de finalización del tratamiento' THEN 18
  WHEN N'Vía de administración' THEN 19
  WHEN N'Especifique otra vía de administración' THEN 20
  WHEN N'Número de registro sanitario' THEN 21
  WHEN N'Número de lote' THEN 22
  WHEN N'Diluyente/solvente de reconstitución/dilución (si aplica)' THEN 23
  WHEN N'Acción tomada' THEN 24
  WHEN N'Antecedentes relevantes' THEN 25
  WHEN N'Medicamentos concomitantes' THEN 26
  WHEN N'Estudios realizados' THEN 27
  WHEN N'Nombre completo del reportante' THEN 28
  WHEN N'Profesión del reportante' THEN 29
  WHEN N'Institución' THEN 30
  WHEN N'Teléfono del reportante' THEN 31
  WHEN N'Correo electrónico del reportante' THEN 32
  ELSE display_order END
WHERE id_process_category = @proc;

UPDATE dbo.process_form_field
   SET field_type = N'textarea'
 WHERE id_process_category = @proc
   AND field_type IN (N'text', N'textarea')
   AND field_label IN (
     N'Descripción del evento',
     N'Acción tomada',
     N'Antecedentes relevantes',
     N'Medicamentos concomitantes',
     N'Estudios realizados'
   );

DECLARE @fields INT = (SELECT COUNT(*) FROM dbo.process_form_field WHERE id_process_category = @proc AND active = 1);
DECLARE @tasks INT = (SELECT COUNT(*) FROM dbo.task_process_category WHERE id_process_category = @proc AND active = 1);
DECLARE @ext BIT = (SELECT is_external FROM dbo.process_category WHERE id = @proc);
DECLARE @mk NVARCHAR(50) = (SELECT module_key FROM dbo.category_request WHERE id = @cat);
IF @fields < 10 OR @tasks < 1 OR @ext <> 1 OR @mk <> N'pharmacovigilance'
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53163, N'Validation failed: OLP pharmacovigilance external form seed incomplete.', 1;
END

COMMIT TRANSACTION;

SELECT @proc AS process_id,
       @cat AS category_id,
       @company AS company_id,
       @sourceProc AS cloned_from_process_id,
       @fields AS field_count,
       @tasks AS task_count,
       CONCAT(N'/formulario-externo/', CAST(@proc AS nvarchar(20))) AS public_path;
