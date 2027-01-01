/*
  OLP (company 3): move the sales offer to the testing version (9 tasks, with price authorization).
  - Creates a NEW "Oferta de venta" process (same tasks, SAP actions, conditions and form field as testing).
  - Links it in dbo.sales_company_config, switches the price check on (valida_precio = 1).
  - Sets the old offer process (@oldOffer) to active = 0. Its requests and history stay.
  - Approvers: @prices must be filled (the script STOPS if it is empty). Commercial and administrative keep
    the real approvers of the old process.
  Guard DB_NAME() = 'KRONOSDB'. One transaction, XACT_ABORT.
  ROLLBACK: prisma/manual/2026-12-09-sales-olp-offer-upgrade-rollback.sql
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB'
  THROW 51620, N'Unexpected database: this script is only for KRONOSDB (production). Nothing was changed.', 1;

/* ---------------------------------------------------------------- PARAMETERS */
DECLARE @company INT = 3;
DECLARE @oldOffer INT = 370;
DECLARE @owner_email NVARCHAR(320) = N'nicolas.rivera@gsslatam.com';
DECLARE @prices_email NVARCHAR(320) = N'nicolas.rivera@gsslatam.com';  -- Provisional (2026-12-09): change it in the process admin when OLP names the price approver.
DECLARE @commercial_email NVARCHAR(320) = N'mauricio.duque@onelatampharma.com';
DECLARE @admin_email NVARCHAR(320) = N'catalina.sanchez@gsslatam.com';

/* ---------------------------------------------------------------- CHECKS */
IF LTRIM(RTRIM(@prices_email)) = N''
  THROW 51621, N'@prices_email is empty. Nothing was changed.', 1;
IF (SELECT COUNT(*) FROM dbo.[user] WHERE email IN (@owner_email, @prices_email, @commercial_email, @admin_email))
   < (SELECT COUNT(DISTINCT e) FROM (VALUES (@owner_email), (@prices_email), (@commercial_email), (@admin_email)) v(e))
  THROW 51622, N'Some approver does not exist in dbo.[user]. Nothing was changed.', 1;
IF NOT EXISTS (SELECT 1 FROM dbo.sales_company_config WHERE id_company = @company AND id_process_category_oferta = @oldOffer)
  THROW 51623, N'The company is not linked to @oldOffer (already moved?). Nothing was changed.', 1;

DECLARE @priceType INT = (SELECT id FROM dbo.types_authorization WHERE type_authorization = N'Ventas · Precios');
DECLARE @commercialType INT = (SELECT id FROM dbo.types_authorization WHERE type_authorization = N'Ventas · Extracupo dirección comercial');
DECLARE @adminType INT = (SELECT id FROM dbo.types_authorization WHERE type_authorization = N'Ventas · Extracupo dirección administrativa');
IF @priceType IS NULL OR @commercialType IS NULL OR @adminType IS NULL
  THROW 51624, N'Missing sales authorization types. Nothing was changed.', 1;

DECLARE @owner NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = @owner_email);
DECLARE @uPrices NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = @prices_email);
DECLARE @uCommercial NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = @commercial_email);
DECLARE @uAdmin NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = @admin_email);
DECLARE @cat INT = (SELECT id_category_request FROM dbo.process_category WHERE id = @oldOffer);

SELECT N'BEFORE' AS moment, s.id_company, s.valida_precio, s.id_process_category_oferta,
       (SELECT active FROM dbo.process_category WHERE id = @oldOffer) AS old_offer_active,
       (SELECT COUNT(*) FROM dbo.process_category_request_general r WHERE r.id_process_category = @oldOffer) AS old_offer_requests
FROM dbo.sales_company_config s WHERE s.id_company = @company;

BEGIN TRY
  BEGIN TRAN;
  DECLARE @offer INT, @field INT, @optCredit INT, @optPrice INT;
  INSERT INTO dbo.process_category (process, id_category_request, assigned, description, active, id_status, cost_center, is_external)
  VALUES (N'Oferta de venta', @cat, @owner, N'Oferta de venta en SAP.', 1, 6, NULL, 0);
  SET @offer = SCOPE_IDENTITY();
  INSERT INTO dbo.user_process_category_request_general (id_process_category, id_user) VALUES (@offer, @owner);
  INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, config_json, editable)
  VALUES (@offer, N'Resultado de la evaluación de venta', N'select', 0, 1, 99, N'{"system":true}', 0);
  SET @field = SCOPE_IDENTITY();
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@field, N'Excede cupo', 1, 1); SET @optCredit = SCOPE_IDENTITY();
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@field, N'Requiere autorización de precio', 1, 2); SET @optPrice = SCOPE_IDENTITY();

  DECLARE @tasks TABLE (ord INT PRIMARY KEY, task NVARCHAR(200), is_auth BIT, type_auth INT NULL, kind NVARCHAR(20), closes BIT,
                        trigger_event NVARCHAR(20), action_key NVARCHAR(60), cond NVARCHAR(10) NULL, id_user NVARCHAR(255) NULL, id INT NULL);
  INSERT INTO @tasks (ord, task, is_auth, type_auth, kind, closes, trigger_event, action_key, cond, id_user) VALUES
    (0, N'Evaluar reglas de venta (precio y cupo)', 0, NULL, N'sap_executor', 0, N'on_execute', N'sales.evaluate_rules', NULL, NULL),
    (1, N'Pasar a En autorización de precios', 0, NULL, N'sap_executor', 0, N'on_execute', N'sales.state_ap', N'price', NULL),
    (2, N'Autorizar precios', 1, @priceType, N'authorization', 0, N'on_reject', N'sales.state_rejected', N'price', @uPrices),
    (3, N'Revaluar cupo', 0, NULL, N'sap_executor', 0, N'on_execute', N'sales.reevaluate_credit', N'price', NULL),
    (4, N'Pasar a En autorización de extracupo', 0, NULL, N'sap_executor', 0, N'on_execute', N'sales.state_ae', N'credit', NULL),
    (5, N'Autorizar extracupo · Dirección comercial', 1, @commercialType, N'authorization', 0, N'on_reject', N'sales.state_rejected', N'credit', @uCommercial),
    (6, N'Pasar a En autorización por dirección administrativa', 0, NULL, N'sap_executor', 0, N'on_execute', N'sales.state_aeda', N'credit', NULL),
    (7, N'Autorizar extracupo · Dirección administrativa', 1, @adminType, N'authorization', 0, N'on_reject', N'sales.state_rejected', N'credit', @uAdmin),
    (8, N'Crear pedido de venta en SAP', 0, NULL, N'sap_executor', 1, N'on_execute', N'sales.create_order', NULL, NULL);

  DECLARE @ord INT = 0;
  WHILE @ord <= 8
  BEGIN
    INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
      SELECT task, @offer, 1, 0, NULL, 1, ord, is_auth, type_auth, NULL, kind, closes FROM @tasks WHERE ord = @ord;
    UPDATE @tasks SET id = SCOPE_IDENTITY() WHERE ord = @ord;
    SET @ord += 1;
  END
  INSERT INTO dbo.task_sap_action (id_task, trigger_event, action_key, mapping, display_order, active)
    SELECT id, trigger_event, action_key, NULL, 1, 1 FROM @tasks;
  INSERT INTO dbo.task_condition_option (id_task, id_option)
    SELECT id, CASE cond WHEN N'price' THEN @optPrice ELSE @optCredit END FROM @tasks WHERE cond IS NOT NULL;
  INSERT INTO dbo.user_task_request_general (id_task, id_user) SELECT id, id_user FROM @tasks WHERE id_user IS NOT NULL;
  INSERT INTO dbo.user_types_authorization (type_authorization, id_user)
    SELECT DISTINCT type_auth, id_user FROM @tasks t
    WHERE id_user IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.user_types_authorization ut WHERE ut.id_user = t.id_user AND ut.type_authorization = t.type_auth);

  UPDATE dbo.sales_company_config SET id_process_category_oferta = @offer, valida_precio = 1 WHERE id_company = @company;
  UPDATE dbo.process_category SET active = 0 WHERE id = @oldOffer;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT N'AFTER' AS moment, s.id_company, s.valida_precio, s.id_process_category_oferta,
       (SELECT COUNT(*) FROM dbo.task_process_category t WHERE t.id_process_category = s.id_process_category_oferta) AS offer_tasks,
       (SELECT active FROM dbo.process_category WHERE id = @oldOffer) AS old_offer_active
FROM dbo.sales_company_config s WHERE s.id_company = @company;
