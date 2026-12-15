/*
  APPLY (TEST) — "Mis tableros": ANS (SLA) fields of the my_requests source. 2026-12-10.
  Requested by Nicolás Rivera, SynerLink conversation 6, message 1763.

  WHAT IT DOES (idempotent): data_source.allowed_columns of my_requests also lists the new
  dimension sla_status and the new measure days_to_due. Without it the app drops both fields
  (effectiveModel) and blocks that use them show a notice (fail closed).
  Reversal: set allowed_columns back to the previous list (without ,sla_status,days_to_due).
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53141, N'Unexpected database for this script.', 1;

BEGIN TRANSACTION;

UPDATE dbo.data_source
   SET allowed_columns = allowed_columns + N',sla_status,days_to_due', updated_at = SYSUTCDATETIME()
 WHERE source_key = N'my_requests'
   AND CHARINDEX(N',sla_status,', N',' + allowed_columns + N',') = 0;

DECLARE @ok INT = (SELECT COUNT(*) FROM dbo.data_source WHERE source_key = N'my_requests'
                    AND CHARINDEX(N',sla_status,', N',' + allowed_columns + N',') > 0
                    AND CHARINDEX(N',days_to_due,', N',' + allowed_columns + N',') > 0);
IF @ok <> 1
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53142, N'Validation failed: nothing was changed.', 1;
END;
COMMIT TRANSACTION;

SELECT source_key, allowed_columns, @@TRANCOUNT AS open_transactions FROM dbo.data_source WHERE source_key = N'my_requests';
