/*
  Projects: manual order of the project files. ROLLBACK. 2026-12-17.
  DATABASE: KRONOSDB_PRUEBAS, kronos_ci or KRONOSDB. Run it AFTER the code is back to the previous version
  (the new code reads dbo.chat_project_file.sort_order).

  WHAT IT DOES (idempotent, one batch, one transaction):
    1. Drops dbo.chat_project_file.sort_order (the manual order is lost; files show newest first again).
    2. Restores the audit CHECK chat_project_event_via_ck without 'file' ONLY when no audit row uses it.
       Audit rows are insert-only (trigger), so when 'file' rows exist the wider CHECK stays: it is harmless.
  LOCKS: dropping a column takes a schema lock on chat_project_file for milliseconds. LOCK_TIMEOUT 5000.
  CHECK: the column is gone and the CHECK is trusted; otherwise ROLLBACK + THROW. Never leaves a transaction open.
*/
SET XACT_ABORT ON; SET NOCOUNT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB') THROW 51765, N'Unexpected database for this script.', 1;
IF OBJECT_ID(N'dbo.chat_project_file', N'U') IS NULL THROW 51766, N'Missing table dbo.chat_project_file.', 1;

SELECT DB_NAME() AS db, 'before' AS moment, COL_LENGTH(N'dbo.chat_project_file', N'sort_order') AS sort_order_len,
  (SELECT COUNT(*) FROM dbo.chat_project_event WHERE entity = N'file') AS file_events;

BEGIN TRY
  BEGIN TRANSACTION;

  IF COL_LENGTH(N'dbo.chat_project_file', N'sort_order') IS NOT NULL
    ALTER TABLE dbo.chat_project_file DROP COLUMN sort_order;

  IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'chat_project_event_via_ck' AND definition LIKE N'%''file''%')
     AND NOT EXISTS (SELECT 1 FROM dbo.chat_project_event WHERE entity = N'file')
  BEGIN
    ALTER TABLE dbo.chat_project_event DROP CONSTRAINT chat_project_event_via_ck;
    EXEC(N'ALTER TABLE dbo.chat_project_event WITH CHECK ADD CONSTRAINT chat_project_event_via_ck
      CHECK ([via] IN (N''web'', N''puente'', N''mcp'') AND [entity] IN (N''tarea'', N''solicitud'', N''propuesta'', N''concesion'', N''reunion''));');
  END;

  IF COL_LENGTH(N'dbo.chat_project_file', N'sort_order') IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'chat_project_event_via_ck' AND is_not_trusted = 0)
  BEGIN
    ROLLBACK TRANSACTION;
    THROW 51767, N'Check failed after the rollback (column still there or CHECK missing): rolled back.', 1;
  END;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, 'after' AS moment, COL_LENGTH(N'dbo.chat_project_file', N'sort_order') AS sort_order_len,
  (SELECT COUNT(*) FROM sys.check_constraints WHERE name = N'chat_project_event_via_ck' AND definition LIKE N'%''file''%') AS check_has_file;
SELECT @@TRANCOUNT AS open_transactions;
