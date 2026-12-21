/*
  Rollback of 2026-12-21-resolve-ticket-permission-{TEST,PROD}.sql (both databases).
  Removes the grants of kronos_resolve_ticket from every API client and the catalog row.
  It does NOT change api_client.access_mode: use the "Permisos API" screen for that.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53186, N'Unexpected database.', 1;

BEGIN TRANSACTION;

DELETE FROM dbo.api_client_permission_company WHERE permission_code = N'kronos_resolve_ticket';
DELETE FROM dbo.api_client_permission WHERE permission_code = N'kronos_resolve_ticket';
DELETE FROM dbo.api_permission WHERE code = N'kronos_resolve_ticket';

DECLARE @left INT = (SELECT COUNT(*) FROM dbo.api_permission WHERE code = N'kronos_resolve_ticket')
                  + (SELECT COUNT(*) FROM dbo.api_client_permission WHERE permission_code = N'kronos_resolve_ticket');
IF @left <> 0
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53187, N'Validation failed: kronos_resolve_ticket rows remain.', 1;
END

COMMIT TRANSACTION;

SELECT @left AS remaining_rows, @@TRANCOUNT AS open_transactions;
