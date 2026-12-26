/* Removes the restricted user of the UI preview. TESTING database only. Stop the preview first. */
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 50000, 'Testing database only.', 1;
BEGIN TRY
  BEGIN TRAN;
  DROP USER IF EXISTS preview_app;
  IF DATABASE_PRINCIPAL_ID(N'preview_app') IS NOT NULL THROW 50001, 'preview_app still exists.', 1;
  COMMIT;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK;
  THROW;
END CATCH;
