/* =============================================================================
   Process "Solicitud de conectores para agentes IA" for one company
   -----------------------------------------------------------------------------
   Same flow as the original process: three sequential tasks (authorization ->
   installation -> security audit), no dynamic form and no required files. Only
   the authorizer changes. It writes the same tables and values as the workflow
   screen (POST /api/requests-general/create-workflow), but leaves the process
   active (active = 1, id_status = 6).

   Idempotent: if the company already has a process with that name, in ANY of its
   categories and active or not, it writes nothing and reports it.

   One batch (do not add GO): it validates the counts and then commits, or rolls
   everything back and throws. Nothing stays open.

   USE
   - Replace every {{...}} value. TESTING: EXPECTED_DB = KRONOSDB_PRUEBAS.
   - PRODUCTION: only with explicit authorization, EXPECTED_DB = KRONOSDB.
   - CREATE_CATEGORY: 1 only in TESTING, if the company has no such category.

   WAY BACK
   - Run ia-access-process-rollback.template.sql with the id_process_category that
     this script returns. It refuses if a request already uses the process.
   - Once requests exist, deactivate instead: active = 0 from the workflow screen.
   ============================================================================= */
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

DECLARE @expected_db        sysname       = N'{{EXPECTED_DB}}';
DECLARE @company_name       nvarchar(200) = N'{{COMPANY_NAME}}';
DECLARE @category_like      nvarchar(200) = N'{{CATEGORY_LIKE}}';
DECLARE @create_category    bit           = {{CREATE_CATEGORY}};
DECLARE @category_new_name  nvarchar(200) = N'Tecnologia';
DECLARE @process_name       varchar(1000) = 'Solicitud de conectores para agentes IA';
DECLARE @auth_type_name     nvarchar(200) = N'Autorizacion agentes ia';
DECLARE @authorizer_email   nvarchar(255) = N'{{AUTHORIZER_EMAIL}}';
DECLARE @installer_email    nvarchar(255) = N'nicolas.rivera@gsslatam.com';
DECLARE @auditor_email      nvarchar(255) = N'ivan.gutierrez@gsslatam.com';
DECLARE @owner_email        nvarchar(255) = N'nicolas.rivera@gsslatam.com';

DECLARE @id_company int, @n_cat int, @id_category int, @existing int, @existing_active bit;
DECLARE @id_authorizer nvarchar(255), @id_installer nvarchar(255), @id_auditor nvarchar(255), @id_owner nvarchar(255);
DECLARE @id_type int, @id_process int, @id_t1 int, @id_t2 int, @id_t3 int;
DECLARE @t TABLE (id int);

BEGIN TRY
  IF DB_NAME() <> @expected_db
    THROW 50001, 'DB_NAME() does not match @expected_db. Nothing was changed.', 1;

  BEGIN TRANSACTION;

  SET @id_company = (SELECT id_company FROM company WHERE UPPER(LTRIM(RTRIM(company))) = UPPER(@company_name));
  IF @id_company IS NULL THROW 50002, 'Company not found. Nothing was changed.', 1;

  -- Existing process: all the categories of the company, before writing anything.
  SELECT TOP 1 @existing = pc.id, @existing_active = pc.active
    FROM process_category pc WITH (UPDLOCK, HOLDLOCK)
    JOIN company_category_request ccr ON ccr.id_category_request = pc.id_category_request
   WHERE ccr.id_company = @id_company AND LTRIM(RTRIM(pc.process)) = @process_name
   ORDER BY pc.active DESC, pc.id;
  IF @existing IS NOT NULL
  BEGIN
    COMMIT TRANSACTION;
    SELECT 'already exists' AS result, @existing AS id_process_category, @existing_active AS active, @id_company AS id_company;
    RETURN;
  END

  -- People: they must exist and be active.
  SET @id_authorizer = (SELECT id FROM [user] WHERE LOWER(email) = LOWER(@authorizer_email) AND isActive = 1);
  SET @id_installer  = (SELECT id FROM [user] WHERE LOWER(email) = LOWER(@installer_email) AND isActive = 1);
  SET @id_auditor    = (SELECT id FROM [user] WHERE LOWER(email) = LOWER(@auditor_email) AND isActive = 1);
  SET @id_owner      = (SELECT id FROM [user] WHERE LOWER(email) = LOWER(@owner_email) AND isActive = 1);
  IF @id_authorizer IS NULL OR @id_installer IS NULL OR @id_auditor IS NULL OR @id_owner IS NULL
    THROW 50005, 'A user (authorizer, installer, auditor or owner) is missing or inactive. Nothing was changed.', 1;

  SELECT @n_cat = COUNT(*), @id_category = MIN(cr.id)
    FROM category_request cr
    JOIN company_category_request ccr ON ccr.id_category_request = cr.id
   WHERE ccr.id_company = @id_company AND cr.active = 1 AND cr.category LIKE @category_like;
  IF @n_cat = 0 AND @create_category = 1
  BEGIN
    INSERT INTO category_request (category, active) VALUES (@category_new_name, 1);
    SET @id_category = SCOPE_IDENTITY();
    INSERT INTO company_category_request (id_company, id_category_request) VALUES (@id_company, @id_category);
  END
  ELSE IF @n_cat <> 1
    THROW 50004, 'The category is missing or ambiguous for the company. Nothing was changed.', 1;

  SET @id_type = (SELECT TOP 1 id FROM types_authorization WHERE type_authorization = @auth_type_name ORDER BY id);
  IF @id_type IS NULL
  BEGIN
    INSERT INTO types_authorization (type_authorization) VALUES (@auth_type_name);
    SET @id_type = SCOPE_IDENTITY();
  END

  INSERT INTO process_category (process, id_category_request, active, id_status, cost_center, is_external)
  OUTPUT INSERTED.id INTO @t
  VALUES (@process_name, @id_category, 1, 6, N'Tecnología', 0);
  SET @id_process = (SELECT id FROM @t); DELETE FROM @t;
  INSERT INTO user_process_category_request_general (id_process_category, id_user) VALUES (@id_process, @id_owner);

  INSERT INTO task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization)
  OUTPUT INSERTED.id INTO @t
  VALUES (N'Autorizacion del conector', @id_process, 1, 0, N'Tecnología', 1, 0, 1, @id_type);
  SET @id_t1 = (SELECT id FROM @t); DELETE FROM @t;
  INSERT INTO user_task_request_general (id_task, id_user) VALUES (@id_t1, @id_authorizer);

  INSERT INTO task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization)
  OUTPUT INSERTED.id INTO @t
  VALUES (N'Instalación de conector ', @id_process, 1, 0, NULL, 1, 1, 0, NULL);
  SET @id_t2 = (SELECT id FROM @t); DELETE FROM @t;
  INSERT INTO user_task_request_general (id_task, id_user) VALUES (@id_t2, @id_installer);

  INSERT INTO task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization)
  OUTPUT INSERTED.id INTO @t
  VALUES (N'Auditoria de seguridad', @id_process, 1, 0, N'Tecnología', 1, 2, 0, NULL);
  SET @id_t3 = (SELECT id FROM @t); DELETE FROM @t;
  INSERT INTO user_task_request_general (id_task, id_user) VALUES (@id_t3, @id_auditor);

  -- Validation: 1 process in the company, 1 owner, 3 active tasks and 3 assignees, or nothing.
  IF (SELECT COUNT(*) FROM process_category pc
        JOIN company_category_request ccr ON ccr.id_category_request = pc.id_category_request
       WHERE ccr.id_company = @id_company AND LTRIM(RTRIM(pc.process)) = @process_name) <> 1
    OR (SELECT COUNT(*) FROM user_process_category_request_general WHERE id_process_category = @id_process) <> 1
    OR (SELECT COUNT(*) FROM task_process_category WHERE id_process_category = @id_process AND active = 1) <> 3
    OR (SELECT COUNT(*) FROM user_task_request_general WHERE id_task IN (@id_t1, @id_t2, @id_t3)) <> 3
    THROW 50006, 'Validation failed. Everything is rolled back.', 1;

  COMMIT TRANSACTION;

  SELECT 'created' AS result, @id_process AS id_process_category, @id_company AS id_company, @id_category AS id_category,
         @id_type AS id_type_authorization, @id_t1 AS authorization_task, @id_t2 AS installation_task, @id_t3 AS audit_task;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
