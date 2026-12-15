-- PROD (KRONOSDB).
-- Creates an external pharmacovigilance workflow for Farmalogica so the public
-- URL /formulario-externo/<id> can create a requests_general row (option A).
-- Idempotent by process name + category.
-- Do NOT reuse process id 253: in KRONOSDB that id is already the payment request process.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

DECLARE @company INT = (SELECT TOP 1 id_company FROM dbo.company WHERE company LIKE N'FARMALOGICA%' ORDER BY id_company);
IF @company IS NULL THROW 53130, N'FARMALOGICA company not found in production.', 1;

DECLARE @juan NVARCHAR(64) = (SELECT TOP 1 id FROM dbo.[user] WHERE LOWER(email) = N'juan.fonseca@gsslatam.com' AND isActive = 1);
IF @juan IS NULL THROW 53131, N'Juan Fonseca user not found (pilot assignee).', 1;

-- System user used as createdby on public submits (no login). Present in PRUEBAS; missing in KRONOSDB until now.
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

-- Category dedicated to Farmalogica only (do not reuse ABAMIA's "farmacobigilancia").
DECLARE @cat INT = (
  SELECT TOP 1 cr.id
  FROM dbo.category_request cr
  INNER JOIN dbo.company_category_request ccr ON ccr.id_category_request = cr.id AND ccr.id_company = @company
  WHERE cr.category = N'Farmacovigilancia'
  ORDER BY cr.id
);

IF @cat IS NULL
BEGIN
  INSERT INTO dbo.category_request (category, active) VALUES (N'Farmacovigilancia', 1);
  SET @cat = SCOPE_IDENTITY();
  INSERT INTO dbo.company_category_request (id_company, id_category_request) VALUES (@company, @cat);
END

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
    N'Formulario público de farmacovigilancia (sitio Farmalógica). Cada envío crea una solicitud en SynerLink.',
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
         description = N'Formulario público de farmacovigilancia (sitio Farmalógica). Cada envío crea una solicitud en SynerLink.'
   WHERE id = @proc;
END

IF NOT EXISTS (
  SELECT 1 FROM dbo.user_process_category_request_general WHERE id_process_category = @proc AND id_user = @juan
)
  INSERT INTO dbo.user_process_category_request_general (id_process_category, id_user) VALUES (@proc, @juan);

-- Single closing task for the pilot (Juan). Replace assignee later with the PV mailbox owner.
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

-- Form fields (flat MVP matching farmalogica.com.co/Farmacovigilancia.html)
IF NOT EXISTS (SELECT 1 FROM dbo.process_form_field WHERE id_process_category = @proc)
BEGIN
  DECLARE @f INT;

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'País', N'select', 1, 1, 0, 0);
  SET @f = SCOPE_IDENTITY();
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES
    (@f, N'Colombia', 1, 0), (@f, N'Guatemala', 1, 1), (@f, N'Otro', 1, 2);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Municipio / distrito / comuna', N'text', 0, 1, 1, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Iniciales del paciente', N'text', 1, 1, 2, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Edad', N'text', 1, 1, 3, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Peso (kg)', N'number', 0, 1, 4, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Talla (cm)', N'number', 0, 1, 5, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Grupo etario', N'select', 0, 1, 6, 0);
  SET @f = SCOPE_IDENTITY();
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES
    (@f, N'Neonato', 1, 0), (@f, N'Lactante', 1, 1), (@f, N'Niño', 1, 2),
    (@f, N'Adolescente', 1, 3), (@f, N'Adulto', 1, 4), (@f, N'Adulto mayor', 1, 5);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Sexo', N'select', 1, 1, 7, 0);
  SET @f = SCOPE_IDENTITY();
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES
    (@f, N'Masculino', 1, 0), (@f, N'Femenino', 1, 1), (@f, N'Otro', 1, 2);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'¿Está embarazada?', N'select', 0, 1, 8, 0);
  SET @f = SCOPE_IDENTITY();
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES
    (@f, N'Sí', 1, 0), (@f, N'No', 1, 1), (@f, N'No aplica', 1, 2);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Descripción del evento', N'text', 1, 1, 9, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Fecha del evento', N'date', 1, 1, 10, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Resultado del evento', N'select', 0, 1, 11, 0);
  SET @f = SCOPE_IDENTITY();
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES
    (@f, N'Recuperado', 1, 0), (@f, N'En recuperación', 1, 1), (@f, N'No recuperado', 1, 2),
    (@f, N'Fatal', 1, 3), (@f, N'Desconocido', 1, 4);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'¿Es un evento serio?', N'select', 0, 1, 12, 0);
  SET @f = SCOPE_IDENTITY();
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES
    (@f, N'Sí', 1, 0), (@f, N'No', 1, 1), (@f, N'Desconocido', 1, 2);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Nombre del medicamento', N'text', 1, 1, 13, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Indicación terapéutica', N'text', 1, 1, 14, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Dosis', N'text', 1, 1, 15, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Frecuencia', N'text', 0, 1, 16, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Fecha de inicio del tratamiento', N'date', 1, 1, 17, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Fecha de finalización del tratamiento', N'date', 0, 1, 18, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Vía de administración', N'select', 1, 1, 19, 0);
  SET @f = SCOPE_IDENTITY();
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES
    (@f, N'Oral', 1, 0), (@f, N'Intramuscular', 1, 1), (@f, N'Intravenosa', 1, 2),
    (@f, N'Subcutánea', 1, 3), (@f, N'Tópica', 1, 4), (@f, N'Otra', 1, 5);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Número de registro sanitario', N'text', 0, 1, 20, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Número de lote', N'text', 0, 1, 21, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Diluyente / solvente (si aplica)', N'text', 0, 1, 22, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Acción tomada', N'text', 1, 1, 23, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Antecedentes relevantes', N'text', 0, 1, 24, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Medicamentos concomitantes', N'text', 0, 1, 25, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Estudios realizados', N'text', 0, 1, 26, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Nombre del reportante', N'text', 1, 1, 27, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Profesión del reportante', N'text', 0, 1, 28, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Institución', N'text', 0, 1, 29, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Teléfono del reportante', N'text', 0, 1, 30, 0);

  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
  VALUES (@proc, N'Correo electrónico del reportante', N'text', 1, 1, 31, 0);
END

DECLARE @fields INT = (SELECT COUNT(*) FROM dbo.process_form_field WHERE id_process_category = @proc AND active = 1);
DECLARE @tasks INT = (SELECT COUNT(*) FROM dbo.task_process_category WHERE id_process_category = @proc AND active = 1);
DECLARE @ext BIT = (SELECT is_external FROM dbo.process_category WHERE id = @proc);
IF @fields < 10 OR @tasks < 1 OR @ext <> 1
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53133, N'Validation failed: pharmacovigilance external form seed incomplete.', 1;
END

COMMIT TRANSACTION;

SELECT @proc AS process_id,
       @cat AS category_id,
       @company AS company_id,
       @fields AS field_count,
       @tasks AS task_count,
       CONCAT(N'https://groupsharedservices.farmalogica.com:8445/formulario-externo/', CAST(@proc AS nvarchar(20))) AS public_url;
