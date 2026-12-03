/*
  Rollback of 2026-12-01-sales-olp-price-control (TEST): OLP back to cupo only.
  Removes the three price tasks of the OLP offer flow (only if no request uses them), restores the order of the
  other tasks and the name of the first one, and sets valida_precio = 0. One transaction, XACT_ABORT.
*/
SET XACT_ABORT ON; SET NOCOUNT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 50101, N'Wrong database: expected KRONOSDB_PRUEBAS. Nothing was changed.', 1;
DECLARE @proc INT = (SELECT id_process_category_oferta FROM dbo.sales_company_config WHERE id_company = 3);
DECLARE @tasks TABLE (id INT PRIMARY KEY);
INSERT INTO @tasks SELECT t.id FROM dbo.task_process_category t
  WHERE t.id_process_category = @proc AND t.display_order BETWEEN 1 AND 3
    AND t.task IN (N'Pasar a «En autorización de precios»', N'Autorizar precios', N'Revaluar cupo');
IF EXISTS (SELECT 1 FROM dbo.task_request_general WHERE id_task IN (SELECT id FROM @tasks))
  THROW 50106, N'Some requests already used the price tasks: deactivate them instead (active = 0). Nothing was changed.', 1;
BEGIN TRY
  BEGIN TRAN;
  DELETE FROM dbo.task_sap_action WHERE id_task IN (SELECT id FROM @tasks);
  DELETE FROM dbo.task_condition_option WHERE id_task IN (SELECT id FROM @tasks);
  DELETE FROM dbo.user_task_request_general WHERE id_task IN (SELECT id FROM @tasks);
  DELETE FROM dbo.task_process_category WHERE id IN (SELECT id FROM @tasks);
  IF @@ROWCOUNT > 0
    UPDATE dbo.task_process_category SET display_order = display_order - 3 WHERE id_process_category = @proc AND display_order >= 4;
  UPDATE dbo.task_process_category SET task = N'Evaluar reglas de venta (cupo)' WHERE id_process_category = @proc AND display_order = 0 AND task = N'Evaluar reglas de venta (precio y cupo)';
  UPDATE dbo.sales_company_config SET valida_precio = 0 WHERE id_company = 3;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
SELECT N'AFTER' AS moment, id, task, display_order FROM dbo.task_process_category WHERE id_process_category = @proc ORDER BY display_order;
