/*
  Rollback of 2026-12-09-sales-flows-PROD.sql (sales workflows per company).
  - Clears the three process pointers of dbo.sales_company_config and sets activo = 0 for the companies below.
  - Deletes the sales processes created by that script ONLY when they have no requests; processes with
    requests are deactivated (active = 0) instead, so their history stays.
  - Does not delete the authorization types nor the category "Ventas" (they may be shared).
  Set @expected_db to N'KRONOSDB' (production) or N'KRONOSDB_PRUEBAS'. One transaction, XACT_ABORT, LOCK_TIMEOUT 5000.
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

DECLARE @expected_db sysname = N'KRONOSDB';
IF DB_NAME() <> @expected_db
  THROW 51610, N'Unexpected database. Nothing was changed.', 1;

DECLARE @companies TABLE (id_company INT PRIMARY KEY);
INSERT INTO @companies VALUES (1), (2), (3), (6), (7), (8), (9);

DECLARE @processes TABLE (id INT PRIMARY KEY);
INSERT INTO @processes (id)
  SELECT pc.id FROM dbo.process_category pc
  JOIN dbo.category_request cr ON cr.id = pc.id_category_request
  JOIN dbo.company_category_request ccr ON ccr.id_category_request = cr.id
  WHERE ccr.id_company IN (SELECT id_company FROM @companies) AND cr.category = N'Ventas'
    AND pc.process IN (N'Oferta de venta', N'Pedido directo de venta', N'Actualización de lista de precios');

DECLARE @withRequests TABLE (id INT PRIMARY KEY);
INSERT INTO @withRequests (id)
  SELECT p.id FROM @processes p WHERE EXISTS (SELECT 1 FROM dbo.process_category_request_general r WHERE r.id_process_category = p.id);

BEGIN TRY
  BEGIN TRAN;
  UPDATE dbo.sales_company_config
    SET activo = 0, id_process_category_oferta = NULL, id_process_category_directa = NULL, id_process_category_price_list = NULL
    WHERE id_company IN (SELECT id_company FROM @companies);

  UPDATE dbo.process_category SET active = 0 WHERE id IN (SELECT id FROM @withRequests);

  DECLARE @tasks TABLE (id INT PRIMARY KEY);
  INSERT INTO @tasks SELECT t.id FROM dbo.task_process_category t
    WHERE t.id_process_category IN (SELECT id FROM @processes) AND t.id_process_category NOT IN (SELECT id FROM @withRequests);
  DELETE FROM dbo.task_sap_action WHERE id_task IN (SELECT id FROM @tasks);
  DELETE FROM dbo.task_condition_option WHERE id_task IN (SELECT id FROM @tasks);
  DELETE FROM dbo.user_task_request_general WHERE id_task IN (SELECT id FROM @tasks);
  DELETE FROM dbo.task_process_category WHERE id IN (SELECT id FROM @tasks);
  DELETE o FROM dbo.process_form_field_option o JOIN dbo.process_form_field f ON f.id = o.id_form_field
    WHERE f.id_process_category IN (SELECT id FROM @processes) AND f.id_process_category NOT IN (SELECT id FROM @withRequests);
  DELETE FROM dbo.process_form_field
    WHERE id_process_category IN (SELECT id FROM @processes) AND id_process_category NOT IN (SELECT id FROM @withRequests);
  DELETE FROM dbo.user_process_category_request_general
    WHERE id_process_category IN (SELECT id FROM @processes) AND id_process_category NOT IN (SELECT id FROM @withRequests);
  DELETE FROM dbo.process_category WHERE id IN (SELECT id FROM @processes) AND id NOT IN (SELECT id FROM @withRequests);
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT N'AFTER' AS moment, s.id_company, s.activo, s.id_process_category_oferta, s.id_process_category_directa, s.id_process_category_price_list
FROM dbo.sales_company_config s WHERE s.id_company IN (SELECT id_company FROM @companies);
SELECT id AS deactivated_process_with_requests FROM @withRequests;
