/*
  ROLLBACK — Projects: priority. 2026-12-11.
  Works on KRONOSDB_PRUEBAS, kronos_ci or KRONOSDB. Run it ONLY AFTER the code is rolled back
  (the code selects this column through Prisma). Not needed for a code rollback: the old code
  does not read the column, so it can stay.
  Drops the CHECK constraint chat_project_priority_ck and the column dbo.chat_project.priority.
  The priorities people set are lost. BEFORE (PROD): COPY_ONLY backup, outside business hours.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation then COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB')
  THROW 53175, N'Unexpected database.', 1;

DECLARE @rows_before INT = (SELECT COUNT(*) FROM dbo.chat_project WITH (NOLOCK));

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.chat_project_priority_ck', N'C') IS NOT NULL ALTER TABLE dbo.chat_project DROP CONSTRAINT chat_project_priority_ck;
IF COL_LENGTH(N'dbo.chat_project', N'priority') IS NOT NULL ALTER TABLE dbo.chat_project DROP COLUMN priority;

DECLARE @left INT = (
  SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.chat_project') AND name = N'priority')
  + (SELECT COUNT(*) FROM sys.check_constraints WHERE parent_object_id = OBJECT_ID(N'dbo.chat_project') AND name = N'chat_project_priority_ck');
DECLARE @rows_after INT = (SELECT COUNT(*) FROM dbo.chat_project);
IF @left <> 0 OR @rows_after <> @rows_before
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53176, N'Validation failed: the priority column or constraint is still there. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database], @left AS priority_objects_left, @rows_after AS projects, @@TRANCOUNT AS open_transactions;
