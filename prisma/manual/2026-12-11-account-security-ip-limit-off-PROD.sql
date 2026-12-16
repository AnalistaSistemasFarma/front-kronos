/*
  PROD (2026-12-11) — Account security: turn OFF the per-IP failed-login limit at go-live.
  DATABASE: KRONOSDB. Run right AFTER 2026-12-10-account-security-PROD.sql, before the code.

  WHY: in production every login reaches the app from ONE address (user_login_audit, last 14 days:
  846 attempts from 152 identifiers, all with client_ip 192.168.10.11, the reverse proxy). With the
  default ip_max_failed_attempts = 30, thirty wrong passwords from ANY people inside 15 minutes would
  block the password login of EVERYBODY. The per-account lockout (5 attempts, 15 minutes) stays on.
  Nicolás Rivera can turn the IP limit on in Administración > Usuarios > Seguridad once the real client
  IP reaches the app (X-Forwarded-For from the proxy).

  WHAT IT DOES (idempotent): security_setting.ip_max_failed_attempts = 0 (row id = 1) and one audit row.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK + THROW.
  Reversal: set the value back in the settings screen (it is audited there).
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB'
  THROW 53231, N'Unexpected database: this script is only for KRONOSDB (production).', 1;
IF OBJECT_ID(N'dbo.security_setting', N'U') IS NULL
  THROW 53232, N'Run 2026-12-10-account-security-PROD.sql first.', 1;

BEGIN TRANSACTION;

DECLARE @old INT = (SELECT ip_max_failed_attempts FROM dbo.security_setting WHERE id = 1);
IF @old IS NOT NULL AND @old <> 0
BEGIN
  UPDATE dbo.security_setting
     SET ip_max_failed_attempts = 0, updated_at = SYSUTCDATETIME(), updated_by = N'script 2026-12-11-account-security-ip-limit-off-PROD'
   WHERE id = 1;
  INSERT INTO dbo.security_setting_audit (setting_key, old_value, new_value, changed_by, client_ip)
  VALUES (N'ip_max_failed_attempts', CAST(@old AS NVARCHAR(20)), N'0',
          N'script 2026-12-11 (go-live: every login arrives from the proxy IP 192.168.10.11)', NULL);
END;

DECLARE @now INT = (SELECT ip_max_failed_attempts FROM dbo.security_setting WHERE id = 1);
DECLARE @rows INT = (SELECT COUNT(*) FROM dbo.security_setting);
IF @rows <> 1 OR @now IS NULL OR @now <> 0
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53233, N'Validation failed: the per-IP limit is not 0. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT @old AS ip_limit_before, @now AS ip_limit_after, max_failed_attempts, lockout_minutes, idle_timeout_minutes,
       absolute_session_hours, password_expiry_days, force_change_first_login, force_change_after_reset, @@TRANCOUNT AS open_transactions
  FROM dbo.security_setting WHERE id = 1;
