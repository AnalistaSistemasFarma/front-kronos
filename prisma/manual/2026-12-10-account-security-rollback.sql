/*
  ROLLBACK — Account security (2026-12-10). Drops the 6 tables of 2026-12-10-account-security-{TEST,PROD}.sql.
  ONLY AFTER the code that uses them is rolled back (otherwise the login falls back to the defaults and
  the Security tab fails). LOSES: the settings, their change history, active locks, password history and
  the forced-change flags. To accept that loss, run first in the same session:
      EXEC sp_set_session_context N'account_security_rollback_accepts_loss', 1;
  Valid for KRONOSDB, KRONOSDB_PRUEBAS and kronos_ci. Idempotent. One batch, XACT_ABORT, LOCK_TIMEOUT 5000,
  validation then COMMIT, or ROLLBACK + THROW. No transaction is left open.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53230, N'Unexpected database for the account security rollback.', 1;

IF ISNULL(CONVERT(INT, SESSION_CONTEXT(N'account_security_rollback_accepts_loss')), 0) <> 1
  THROW 53231, N'Rollback refused: set the session flag account_security_rollback_accepts_loss = 1 to accept the data loss.', 1;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.user_credential_state', N'U') IS NOT NULL DROP TABLE [dbo].[user_credential_state];
IF OBJECT_ID(N'dbo.user_password_history', N'U') IS NOT NULL DROP TABLE [dbo].[user_password_history];
IF OBJECT_ID(N'dbo.login_lockout', N'U') IS NOT NULL DROP TABLE [dbo].[login_lockout];
IF OBJECT_ID(N'dbo.login_failure', N'U') IS NOT NULL DROP TABLE [dbo].[login_failure];
IF OBJECT_ID(N'dbo.security_setting_audit', N'U') IS NOT NULL DROP TABLE [dbo].[security_setting_audit];
IF OBJECT_ID(N'dbo.security_setting', N'U') IS NOT NULL DROP TABLE [dbo].[security_setting];

DECLARE @left INT = (
  SELECT COUNT(*) FROM sys.tables
  WHERE schema_id = SCHEMA_ID(N'dbo')
    AND name IN (N'security_setting', N'security_setting_audit', N'login_failure', N'login_lockout', N'user_password_history', N'user_credential_state'));
IF @left <> 0
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53232, N'Account security rollback validation failed: some tables are still there. Nothing was changed.', 1;
END

COMMIT TRANSACTION;
SELECT DB_NAME() AS db, @left AS tables_left;
