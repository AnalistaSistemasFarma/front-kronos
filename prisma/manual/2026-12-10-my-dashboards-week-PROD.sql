/*
  APPLY (PROD) — run only with the production release — "Mis tableros": week dimension of the my_requests source. 2026-12-10.
  Requested by Nicolás Rivera, SynerLink conversation 6, message 1786.

  WHAT IT DOES (idempotent): data_source.allowed_columns of my_requests also lists the new
  dimension week (ISO week of the creation date, "Sem 49 · 30 nov"). Without it the app drops
  the field (effectiveModel) and blocks that use it show a notice (fail closed).
  Reversal: set allowed_columns back to the previous list (without ,week).
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB')
  THROW 53151, N'Unexpected database for this script.', 1;

BEGIN TRANSACTION;

UPDATE dbo.data_source
   SET allowed_columns = allowed_columns + N',week', updated_at = SYSUTCDATETIME()
 WHERE source_key = N'my_requests'
   AND CHARINDEX(N',week,', N',' + allowed_columns + N',') = 0;

DECLARE @ok INT = (SELECT COUNT(*) FROM dbo.data_source WHERE source_key = N'my_requests'
                    AND CHARINDEX(N',week,', N',' + allowed_columns + N',') > 0);
IF @ok <> 1
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53152, N'Validation failed: nothing was changed.', 1;
END;
COMMIT TRANSACTION;

SELECT source_key, allowed_columns, @@TRANCOUNT AS open_transactions FROM dbo.data_source WHERE source_key = N'my_requests';
