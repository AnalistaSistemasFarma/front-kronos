/*
  ROLLBACK — Agent audit → staff type by role (2026-12-03). Drops dbo.ai_role_category: the role overrides edited in
  the UI are LOST (back them up first with SELECT * INTO). Valid for TEST and PROD.
  The page keeps working without the table (default classification rule only).
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB') THROW 51773, N'Unexpected database for this script.', 1;
BEGIN TRY BEGIN TRAN;
IF OBJECT_ID(N'[dbo].[ai_role_category]', N'U') IS NOT NULL DROP TABLE [dbo].[ai_role_category];
IF OBJECT_ID(N'[dbo].[ai_role_category]', N'U') IS NOT NULL
BEGIN
  ROLLBACK;
  THROW 51774, N'Validation failed: the table still exists.', 1;
END;
COMMIT;
END TRY
BEGIN CATCH IF @@TRANCOUNT > 0 ROLLBACK; THROW; END CATCH;
