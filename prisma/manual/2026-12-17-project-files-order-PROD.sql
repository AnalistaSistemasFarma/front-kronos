/*
  Projects: manual order of the project files. PROD. 2026-12-17.
  Requested in SynerLink prod conv. 1, msg 57111.
  DATABASE: KRONOSDB (production) only. DO NOT RUN without the explicit OK of the SynerLink owner.
  ORDER: 1) COPY_ONLY backup of KRONOSDB, 2) this script, 3) the code (schema.prisma reads sort_order).
  The previous code keeps working with the new column. TEST script: 2026-12-17-project-files-order-TEST.sql.

  WHAT IT DOES (additive and idempotent, one batch, one transaction):
    1. dbo.chat_project_file.sort_order INT NULL: manual order shared by every member.
       NULL = never ordered (the page shows those files after the ordered ones, newest first). No row changes.
    2. The project audit CHECK chat_project_event_via_ck also accepts entity = 'file' (action 'reorder').
  LOCKS: adding a NULL column is a metadata-only change; rebuilding the CHECK of chat_project_event (small
  insert-only audit table) takes a schema lock on that table for milliseconds. LOCK_TIMEOUT 5000: if it cannot
  get the lock in 5 s the transaction rolls back; run it again.
  CHECK: the column exists and the CHECK accepts 'file'; otherwise ROLLBACK + THROW. Never leaves a transaction open.
  ROLLBACK: 2026-12-17-project-files-order-rollback.sql
*/
SET XACT_ABORT ON; SET NOCOUNT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB') THROW 51760, N'Unexpected database for this script (PROD).', 1;
IF OBJECT_ID(N'dbo.chat_project_file', N'U') IS NULL THROW 51761, N'Missing table dbo.chat_project_file.', 1;
IF OBJECT_ID(N'dbo.chat_project_event', N'U') IS NULL THROW 51762, N'Missing table dbo.chat_project_event.', 1;

SELECT DB_NAME() AS db, 'before' AS moment, COL_LENGTH(N'dbo.chat_project_file', N'sort_order') AS sort_order_len,
  (SELECT COUNT(*) FROM sys.check_constraints WHERE name = N'chat_project_event_via_ck' AND definition LIKE N'%''file''%') AS check_has_file,
  (SELECT COUNT(*) FROM dbo.chat_project_file) AS files;

BEGIN TRY
  BEGIN TRANSACTION;

  IF COL_LENGTH(N'dbo.chat_project_file', N'sort_order') IS NULL
    ALTER TABLE dbo.chat_project_file ADD sort_order INT NULL;

  IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'chat_project_event_via_ck' AND definition LIKE N'%''file''%')
  BEGIN
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'chat_project_event_via_ck')
      ALTER TABLE dbo.chat_project_event DROP CONSTRAINT chat_project_event_via_ck;
    EXEC(N'ALTER TABLE dbo.chat_project_event WITH CHECK ADD CONSTRAINT chat_project_event_via_ck
      CHECK ([via] IN (N''web'', N''puente'', N''mcp'') AND [entity] IN (N''tarea'', N''solicitud'', N''propuesta'', N''concesion'', N''reunion'', N''file''));');
  END;

  IF COL_LENGTH(N'dbo.chat_project_file', N'sort_order') IS NULL
     OR NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.chat_project_file') AND name = N'sort_order' AND is_nullable = 1 AND system_type_id = TYPE_ID(N'int'))
     OR NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'chat_project_event_via_ck' AND is_not_trusted = 0 AND definition LIKE N'%''file''%' AND definition LIKE N'%''reunion''%')
  BEGIN
    ROLLBACK TRANSACTION;
    THROW 51763, N'Check failed after the change (column sort_order or CHECK with file): rolled back.', 1;
  END;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, 'after' AS moment, COL_LENGTH(N'dbo.chat_project_file', N'sort_order') AS sort_order_len,
  (SELECT COUNT(*) FROM sys.check_constraints WHERE name = N'chat_project_event_via_ck' AND definition LIKE N'%''file''%') AS check_has_file,
  (SELECT COUNT(*) FROM dbo.chat_project_file) AS files;
SELECT @@TRANCOUNT AS open_transactions;
