/*
  Rollback of 2026-12-29-purchase-request-flow-PROD.sql (KRONOSDB). NOT EXECUTED.
  Only works while no purchase request was created with the flow; after that, close the companies with
  2026-12-29-purchase-request-flow-open-PROD.sql (@open = 0) instead.
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB' THROW 53621, N'Unexpected database.', 1;
IF EXISTS (SELECT 1 FROM dbo.purchase_authorization)
  THROW 53622, N'There are purchase requests already. Close the companies instead.', 1;

BEGIN TRY
  BEGIN TRANSACTION;
  DECLARE @processes TABLE (id INT PRIMARY KEY);
  INSERT INTO @processes SELECT DISTINCT id_process_category_auth FROM dbo.purchase_company_config;
  IF EXISTS (SELECT 1 FROM dbo.process_category_request_general r JOIN @processes p ON p.id = r.id_process_category)
    THROW 53623, N'The process has requests. Close the companies instead.', 1;

  DELETE FROM dbo.purchase_company_config;
  DELETE a FROM dbo.task_sap_action a JOIN dbo.task_process_category t ON t.id = a.id_task JOIN @processes p ON p.id = t.id_process_category;
  DELETE t FROM dbo.task_process_category t JOIN @processes p ON p.id = t.id_process_category;
  DELETE u FROM dbo.user_process_category_request_general u JOIN @processes p ON p.id = u.id_process_category;
  DELETE c FROM dbo.process_category c JOIN @processes p ON p.id = c.id;
  DELETE FROM dbo.types_authorization
   WHERE type_authorization = N'Compras · Solicitud de compra'
     AND NOT EXISTS (SELECT 1 FROM dbo.user_types_authorization ut WHERE ut.type_authorization = types_authorization.id)
     AND NOT EXISTS (SELECT 1 FROM dbo.task_process_category t WHERE t.type_authorization = types_authorization.id);
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
SELECT COUNT(*) AS remaining FROM dbo.purchase_company_config;
