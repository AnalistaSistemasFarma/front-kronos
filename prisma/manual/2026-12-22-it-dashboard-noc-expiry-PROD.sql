/*
  APPLY (PRODUCTION), database KRONOSDB. NOT EXECUTED until authorized.
  Dashboard TI - registered expiration date of each monitored service.

  WHAT IT DOES (idempotent, additive): adds the nullable column it_noc_target.expires_on (date).
  Existing rows keep NULL, so no status changes. Same change as 2026-12-22-it-dashboard-noc-expiry.sql (TEST).
  Run BEFORE the code: the deploy checks the column (objetos-requeridos.json) and the monitoring job reads it.
  Reversal: 2026-12-22-it-dashboard-noc-expiry-rollback.sql, only after going back to the previous code.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB' THROW 53501, N'Unexpected database for this script.', 1;
IF OBJECT_ID(N'dbo.it_noc_target', N'U') IS NULL THROW 53502, N'The table it_noc_target does not exist.', 1;
DECLARE @before INT = (SELECT COUNT(*) FROM dbo.it_noc_target);

BEGIN TRANSACTION;

IF COL_LENGTH(N'dbo.it_noc_target', N'expires_on') IS NULL
  EXEC (N'ALTER TABLE dbo.it_noc_target ADD expires_on DATE NULL;');

IF NOT EXISTS (SELECT 1 FROM sys.columns c INNER JOIN sys.types t ON t.user_type_id = c.user_type_id
                WHERE c.object_id = OBJECT_ID(N'dbo.it_noc_target') AND c.name = N'expires_on' AND t.name = N'date' AND c.is_nullable = 1)
   OR (SELECT COUNT(*) FROM dbo.it_noc_target) < @before
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53503, N'Validation failed: nothing was changed.', 1;
END;
COMMIT TRANSACTION;

SELECT COL_LENGTH(N'dbo.it_noc_target', N'expires_on') AS expires_on, @before AS services, @@TRANCOUNT AS open_transactions;
