/*
  MANUAL STEP (PRODUCTION), database KRONOSDB. NOT EXECUTED: needs the explicit authorization of the owner.
  Purchase request flow for the 7 companies, same as the testing database:
    0 SAP task: state "to authorize"        (sequential)
    1 Authorization, pool by type + department (sequential, no fixed person)
    2 SAP task: publish the firm request     (sequential, closes the request)
    3 SAP task: state "rejected"             (only on reject)
    4 SAP task: state "quotation"            (only on quote)
  The process is created INACTIVE: nobody sees it until 2026-12-29-purchase-request-flow-open-PROD.sql
  opens the company. Purchasing emails and currency come from the live SAPSEND of each company.
  @owner_email is the person in charge of the process: that person is told about every new request.
  Adds rows only, idempotent, no DDL. Rollback: 2026-12-29-purchase-request-flow-rollback.sql
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB' THROW 53601, N'Unexpected database.', 1;

DECLARE @owner_email NVARCHAR(255) = N'diana.beltran@gsslatam.com';
DECLARE @owner NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = @owner_email AND isActive = 1);
IF @owner IS NULL THROW 53602, N'The person in charge of the process was not found.', 1;

DECLARE @companies TABLE (id_company INT PRIMARY KEY, name_like NVARCHAR(50), emails NVARCHAR(500), currency NVARCHAR(3), warehouse NVARCHAR(8));
INSERT INTO @companies VALUES
  (1, N'FARMALOGICA%',        N'Compras@gsslatam.com,f24e88d3.farmalogica.com@amer.teams.ms', N'COP', NULL),
  (2, N'LABORATORIOS RYAN%',  N'Compras@gsslatam.com', NULL, N'MPR01'),
  (3, N'ONELATAMPHARMA%',     N'Compras@gsslatam.com', N'COP', NULL),
  (6, N'MEDITRACK%',          N'hector.aragon@farmalogica.com', N'COP', NULL),
  (7, N'ABAMIA%',             N'Compras@gsslatam.com', N'COP', NULL),
  (8, N'GSS%',                N'analista.compras@farmalogica.com,aux.logistica1@farmalogica.com,hma@farmalogica.com,f24e88d3.farmalogica.com@amer.teams.ms', N'COP', NULL),
  (9, N'KELAB%',              N'analista.compras@farmalogica.com,aux.logistica1@farmalogica.com,hma@farmalogica.com,f24e88d3.farmalogica.com@amer.teams.ms', N'COP', NULL);
IF EXISTS (SELECT 1 FROM @companies x WHERE NOT EXISTS (SELECT 1 FROM dbo.company c WHERE c.id_company = x.id_company AND c.company LIKE x.name_like))
  THROW 53603, N'A company id does not match its name.', 1;

BEGIN TRY
  BEGIN TRANSACTION;

  DECLARE @type INT = (SELECT MIN(id) FROM dbo.types_authorization WHERE type_authorization = N'Compras · Solicitud de compra');
  IF @type IS NULL
  BEGIN
    INSERT INTO dbo.types_authorization (type_authorization) VALUES (N'Compras · Solicitud de compra');
    SET @type = SCOPE_IDENTITY();
  END;

  DECLARE @company INT = (SELECT MIN(id_company) FROM @companies);
  DECLARE @category INT, @process INT, @t0 INT, @t2 INT, @t3 INT, @t4 INT;
  WHILE @company IS NOT NULL
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.purchase_company_config WHERE id_company = @company)
    BEGIN
      SET @category = (SELECT MIN(cr.id) FROM dbo.category_request cr
                         JOIN dbo.company_category_request ccr ON ccr.id_category_request = cr.id
                        WHERE ccr.id_company = @company AND cr.active = 1 AND cr.category = N'Abastecimiento y COMEX');
      IF @category IS NULL THROW 53604, N'A company has no active category for the process.', 1;
      IF EXISTS (SELECT 1 FROM dbo.process_category WHERE id_category_request = @category AND process = N'Solicitud de compra')
        THROW 53605, N'The process already exists without configuration. Review it by hand.', 1;

      INSERT INTO dbo.process_category (process, id_category_request, assigned, description, active, id_status, cost_center, is_external)
      VALUES (N'Solicitud de compra', @category, NULL, NULL, 0, 6, NULL, 0);
      SET @process = SCOPE_IDENTITY();
      INSERT INTO dbo.user_process_category_request_general (id_process_category, id_user) VALUES (@process, @owner);

      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, is_sequential, display_order, is_authorization, type_authorization, task_kind, closes_request)
      VALUES (N'Pasar a Por autorizar en SAP', @process, 1, 0, 1, 0, 0, NULL, N'sap_executor', 0);
      SET @t0 = SCOPE_IDENTITY();
      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, is_sequential, display_order, is_authorization, type_authorization, task_kind, closes_request)
      VALUES (N'Autorizar solicitud de compra', @process, 1, 0, 1, 1, 1, @type, N'authorization', 0);
      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, is_sequential, display_order, is_authorization, type_authorization, task_kind, closes_request)
      VALUES (N'Publicar solicitud en firme en SAP', @process, 1, 0, 1, 2, 0, NULL, N'sap_executor', 1);
      SET @t2 = SCOPE_IDENTITY();
      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, is_sequential, display_order, is_authorization, type_authorization, task_kind, closes_request)
      VALUES (N'Pasar a No aprobado en SAP', @process, 1, 0, 0, 3, 0, NULL, N'sap_executor', 0);
      SET @t3 = SCOPE_IDENTITY();
      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, is_sequential, display_order, is_authorization, type_authorization, task_kind, closes_request)
      VALUES (N'Pasar a En cotización en SAP', @process, 1, 0, 0, 4, 0, NULL, N'sap_executor', 0);
      SET @t4 = SCOPE_IDENTITY();

      INSERT INTO dbo.task_sap_action (id_task, trigger_event, action_key, mapping, display_order, active) VALUES
        (@t0, N'on_execute', N'purchase.state_to_authorize', NULL, 1, 1),
        (@t2, N'on_execute', N'purchase.publish_firm', NULL, 1, 1),
        (@t3, N'on_reject', N'purchase.state_rejected', NULL, 1, 1),
        (@t4, N'on_quote', N'purchase.state_quotation', NULL, 1, 1);

      INSERT INTO dbo.purchase_company_config (id_company, id_process_category_auth, compras_emails, default_currency, default_warehouse)
      SELECT id_company, @process, emails, currency, warehouse FROM @companies WHERE id_company = @company;
    END;
    SET @company = (SELECT MIN(id_company) FROM @companies WHERE id_company > @company);
  END;

  IF EXISTS (SELECT 1 FROM @companies x
              WHERE NOT EXISTS (SELECT 1 FROM dbo.purchase_company_config p WHERE p.id_company = x.id_company
                 AND (SELECT COUNT(*) FROM dbo.task_process_category t WHERE t.id_process_category = p.id_process_category_auth AND t.active = 1) = 5
                 AND (SELECT COUNT(*) FROM dbo.task_sap_action a JOIN dbo.task_process_category t ON t.id = a.id_task
                       WHERE t.id_process_category = p.id_process_category_auth AND a.active = 1) = 4))
    THROW 53606, N'The flow is incomplete in a company. Nothing was changed.', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT c.id_company, c.company, p.id_process_category_auth AS process_id, pc.active AS is_open, p.compras_emails, p.default_currency, p.default_warehouse
  FROM dbo.purchase_company_config p
  JOIN dbo.company c ON c.id_company = p.id_company
  JOIN dbo.process_category pc ON pc.id = p.id_process_category_auth
 ORDER BY c.id_company;
