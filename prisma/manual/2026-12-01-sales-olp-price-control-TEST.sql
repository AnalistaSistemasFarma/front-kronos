/*
  Sales - OLP validates price again (Nicolás Rivera, 2026-12-01): a price different from the list price goes to
  a price authorization, as in SAPSEND and the other companies. Changes the OLP offer flow (process 204):
    + Pasar a «En autorización de precios»  (if «Requiere autorización de precio»)  sales.state_ap
    + Autorizar precios                      (if «Requiere autorización de precio»)  type «Ventas · Precios», test approver Nicolás
    + Revaluar cupo                          (if «Requiere autorización de precio»)  sales.reevaluate_credit
  The cupo tasks and the order move after them; sales_company_config.valida_precio = 1 for OLP (id_company 3).
  Idempotent; one transaction with XACT_ABORT; checks the database and the process before changing anything.
  Rollback: 2026-12-01-sales-olp-price-control-rollback.sql
*/
SET XACT_ABORT ON; SET NOCOUNT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 50101, N'Wrong database: expected KRONOSDB_PRUEBAS. Nothing was changed.', 1;

DECLARE @proc INT = (SELECT id_process_category_oferta FROM dbo.sales_company_config WHERE id_company = 3);
IF @proc IS NULL THROW 50102, N'OLP has no offer flow configured. Nothing was changed.', 1;
DECLARE @nico NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'nicolas.rivera@gsslatam.com');
DECLARE @tipoPre INT = (SELECT id FROM dbo.types_authorization WHERE type_authorization = N'Ventas · Precios');
IF @tipoPre IS NULL THROW 50103, N'Missing authorization type «Ventas · Precios». Nothing was changed.', 1;
DECLARE @field INT = (SELECT id FROM dbo.process_form_field WHERE id_process_category = @proc AND field_label = N'Resultado de la evaluación de venta');
DECLARE @optPre INT = (SELECT id FROM dbo.process_form_field_option WHERE id_form_field = @field AND option_label = N'Requiere autorización de precio');
IF @optPre IS NULL THROW 50104, N'Missing option «Requiere autorización de precio» in the OLP flow. Nothing was changed.', 1;

SELECT N'BEFORE' AS moment, id, task, display_order FROM dbo.task_process_category WHERE id_process_category = @proc ORDER BY display_order;

BEGIN TRY
  BEGIN TRAN;
  IF NOT EXISTS (SELECT 1 FROM dbo.task_process_category t JOIN dbo.task_sap_action a ON a.id_task = t.id
                 WHERE t.id_process_category = @proc AND a.action_key = N'sales.state_ap')
  BEGIN
    -- Make room after «Evaluar reglas» (display_order 0).
    UPDATE dbo.task_process_category SET display_order = display_order + 3 WHERE id_process_category = @proc AND display_order >= 1;
    UPDATE dbo.task_process_category SET task = N'Evaluar reglas de venta (precio y cupo)' WHERE id_process_category = @proc AND display_order = 0 AND task = N'Evaluar reglas de venta (cupo)';

    DECLARE @t1 INT, @t2 INT, @t3 INT;
    INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
    VALUES (N'Pasar a «En autorización de precios»', @proc, 1, 0, NULL, 1, 1, 0, NULL, NULL, N'sap_executor', 0); SET @t1 = SCOPE_IDENTITY();
    INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
    VALUES (N'Autorizar precios', @proc, 1, 0, NULL, 1, 2, 1, @tipoPre, NULL, N'authorization', 0); SET @t2 = SCOPE_IDENTITY();
    INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
    VALUES (N'Revaluar cupo', @proc, 1, 0, NULL, 1, 3, 0, NULL, NULL, N'sap_executor', 0); SET @t3 = SCOPE_IDENTITY();

    INSERT INTO dbo.task_sap_action (id_task, trigger_event, action_key, mapping, display_order, active) VALUES
      (@t1, N'on_execute', N'sales.state_ap', NULL, 1, 1),
      (@t2, N'on_reject', N'sales.state_rejected', NULL, 1, 1),
      (@t3, N'on_execute', N'sales.reevaluate_credit', NULL, 1, 1);
    INSERT INTO dbo.task_condition_option (id_task, id_option) VALUES (@t1, @optPre), (@t2, @optPre), (@t3, @optPre);
    IF @nico IS NOT NULL
    BEGIN
      INSERT INTO dbo.user_task_request_general (id_task, id_user) VALUES (@t2, @nico);
      IF NOT EXISTS (SELECT 1 FROM dbo.user_types_authorization WHERE id_user = @nico AND type_authorization = @tipoPre)
        INSERT INTO dbo.user_types_authorization (type_authorization, id_user) VALUES (@tipoPre, @nico);
    END
  END

  UPDATE dbo.sales_company_config SET valida_precio = 1 WHERE id_company = 3;

  IF NOT EXISTS (SELECT 1 FROM dbo.task_process_category t JOIN dbo.task_sap_action a ON a.id_task = t.id WHERE t.id_process_category = @proc AND a.action_key = N'sales.state_ap')
     OR (SELECT valida_precio FROM dbo.sales_company_config WHERE id_company = 3) <> 1
  BEGIN
    ROLLBACK TRAN;
    THROW 50105, N'Validation failed: the price stage is not in the OLP flow. Rolled back.', 1;
  END
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT N'AFTER' AS moment, t.id, t.task, t.display_order,
       STUFF((SELECT ',' + a.action_key FROM dbo.task_sap_action a WHERE a.id_task = t.id FOR XML PATH('')), 1, 1, '') AS sap_actions
FROM dbo.task_process_category t WHERE t.id_process_category = @proc ORDER BY t.display_order;
SELECT id_company, valida_precio FROM dbo.sales_company_config WHERE id_company = 3;
