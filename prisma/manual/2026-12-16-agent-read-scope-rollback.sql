/*
  Rollback of 2026-12-16-agent-read-scope-{TEST,PROD}.sql. Drops the three configuration tables.
  The MCP treats missing tables as "nothing configured": every database key goes back to the company scope
  (file keys keep their readScope field).
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'KRONOSDB', N'kronos_ci')
  THROW 53173, N'Unexpected database.', 1;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.agent_read_scope_process', N'U') IS NOT NULL DROP TABLE dbo.agent_read_scope_process;
IF OBJECT_ID(N'dbo.agent_read_scope', N'U') IS NOT NULL DROP TABLE dbo.agent_read_scope;
IF OBJECT_ID(N'dbo.sensitive_process_category', N'U') IS NOT NULL DROP TABLE dbo.sensitive_process_category;

DECLARE @left INT =
  CASE WHEN OBJECT_ID(N'dbo.agent_read_scope', N'U') IS NULL THEN 0 ELSE 1 END
  + CASE WHEN OBJECT_ID(N'dbo.agent_read_scope_process', N'U') IS NULL THEN 0 ELSE 1 END
  + CASE WHEN OBJECT_ID(N'dbo.sensitive_process_category', N'U') IS NULL THEN 0 ELSE 1 END;
IF @left <> 0
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53174, N'Validation failed: a read scope table is still there.', 1;
END

COMMIT TRANSACTION;

SELECT @left AS tables_left, @@TRANCOUNT AS open_transactions;
