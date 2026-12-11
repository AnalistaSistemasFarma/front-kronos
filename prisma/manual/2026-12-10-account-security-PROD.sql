/*
  MANUAL STEP (PROD) — Account security: lockout, session and password policy settings. 2026-12-10.
  DATABASE: KRONOSDB (production). The script stops on any other database.
  NOT EXECUTED. Requires Nicolás Rivera's authorization and a deploy window. BEFORE: COPY_ONLY backup.
  It only creates new tables (no lock on existing tables); it can run in business hours, but follow the
  rule: outside 7:00-19:00 if possible.
  Requested by Nicolás Rivera, SynerLink conversation 1, message 50459 (2026-12-10).

  WHAT IT DOES (idempotent; no existing table or row is changed):
    security_setting        one row (id = 1): lockout, session and password policy settings (defaults = the code defaults)
    security_setting_audit  one row per changed setting: who, when, old -> new (insert only)
    login_failure           failed password logins inside the counting window (per identifier and per IP)
    login_lockout           active locks (unlock = delete the row; locked_until NULL = until an admin unlocks)
    user_password_history   previous bcrypt hashes (never the password) to block reuse of the last N
    user_credential_state   per user: last password change (expiry) and the forced change flag
    + the settings row id = 1 with the defaults, only if it does not exist (an existing row is kept).

  SAFE DEFAULTS: no account is locked and nobody is forced to change the password when this runs:
  login_failure and login_lockout start empty and user_credential_state has no rows. API keys (agents,
  MCP, integrations) do not go through the login and are not affected.

  ORDER: BEFORE the code. SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, automatic
  validation (ROLLBACK + THROW on mismatch; COMMIT otherwise). No transaction is left open.
  ROLLBACK: prisma/manual/2026-12-10-account-security-rollback.sql (only AFTER the code is rolled back).
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB')
  THROW 53220, N'Unexpected database: this script is only for KRONOSDB.', 1;

BEGIN TRANSACTION;

/* DDL-BLOCK-START */
IF OBJECT_ID(N'dbo.security_setting', N'U') IS NULL
  CREATE TABLE [dbo].[security_setting] (
    [id]                         INT           NOT NULL CONSTRAINT [security_setting_id_df] DEFAULT 1,
    [max_failed_attempts]        INT           NOT NULL CONSTRAINT [security_setting_max_failed_attempts_df] DEFAULT 5,
    [failure_window_minutes]     INT           NOT NULL CONSTRAINT [security_setting_failure_window_minutes_df] DEFAULT 15,
    [lockout_minutes]            INT           NOT NULL CONSTRAINT [security_setting_lockout_minutes_df] DEFAULT 15,
    [ip_max_failed_attempts]     INT           NOT NULL CONSTRAINT [security_setting_ip_max_failed_attempts_df] DEFAULT 30,
    [lockout_blocks_sso]         BIT           NOT NULL CONSTRAINT [security_setting_lockout_blocks_sso_df] DEFAULT 0,
    [notify_user_on_lockout]     BIT           NOT NULL CONSTRAINT [security_setting_notify_user_on_lockout_df] DEFAULT 1,
    [notify_admins_on_lockout]   BIT           NOT NULL CONSTRAINT [security_setting_notify_admins_on_lockout_df] DEFAULT 1,
    [idle_timeout_minutes]       INT           NOT NULL CONSTRAINT [security_setting_idle_timeout_minutes_df] DEFAULT 30,
    [idle_warning_seconds]       INT           NOT NULL CONSTRAINT [security_setting_idle_warning_seconds_df] DEFAULT 60,
    [absolute_session_hours]     INT           NOT NULL CONSTRAINT [security_setting_absolute_session_hours_df] DEFAULT 12,
    [password_min_length]        INT           NOT NULL CONSTRAINT [security_setting_password_min_length_df] DEFAULT 8,
    [password_require_uppercase] BIT           NOT NULL CONSTRAINT [security_setting_password_require_uppercase_df] DEFAULT 1,
    [password_require_lowercase] BIT           NOT NULL CONSTRAINT [security_setting_password_require_lowercase_df] DEFAULT 1,
    [password_require_digit]     BIT           NOT NULL CONSTRAINT [security_setting_password_require_digit_df] DEFAULT 1,
    [password_require_symbol]    BIT           NOT NULL CONSTRAINT [security_setting_password_require_symbol_df] DEFAULT 1,
    [password_expiry_days]       INT           NOT NULL CONSTRAINT [security_setting_password_expiry_days_df] DEFAULT 0,
    [password_history_count]     INT           NOT NULL CONSTRAINT [security_setting_password_history_count_df] DEFAULT 5,
    [force_change_first_login]   BIT           NOT NULL CONSTRAINT [security_setting_force_change_first_login_df] DEFAULT 1,
    [force_change_after_reset]   BIT           NOT NULL CONSTRAINT [security_setting_force_change_after_reset_df] DEFAULT 1,
    [updated_at]                 DATETIME2     NOT NULL CONSTRAINT [security_setting_updated_at_df] DEFAULT sysutcdatetime(),
    [updated_by]                 NVARCHAR(320) NULL,
    CONSTRAINT [security_setting_pkey] PRIMARY KEY CLUSTERED ([id])
  );
IF OBJECT_ID(N'dbo.CK_security_setting_single_row', N'C') IS NULL
  EXEC sp_executesql N'ALTER TABLE [dbo].[security_setting] ADD CONSTRAINT [CK_security_setting_single_row] CHECK ([id] = 1)';

IF OBJECT_ID(N'dbo.security_setting_audit', N'U') IS NULL
  CREATE TABLE [dbo].[security_setting_audit] (
    [id]          INT IDENTITY(1,1) NOT NULL,
    [setting_key] NVARCHAR(64)  NOT NULL,
    [old_value]   NVARCHAR(200) NULL,
    [new_value]   NVARCHAR(200) NULL,
    [changed_by]  NVARCHAR(320) NOT NULL,
    [changed_at]  DATETIME2     NOT NULL CONSTRAINT [security_setting_audit_changed_at_df] DEFAULT sysutcdatetime(),
    [client_ip]   NVARCHAR(64)  NULL,
    CONSTRAINT [security_setting_audit_pkey] PRIMARY KEY CLUSTERED ([id])
  );
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_security_setting_audit_changed_at' AND object_id = OBJECT_ID(N'dbo.security_setting_audit'))
  EXEC sp_executesql N'CREATE NONCLUSTERED INDEX [IX_security_setting_audit_changed_at] ON [dbo].[security_setting_audit]([changed_at] DESC)';

IF OBJECT_ID(N'dbo.login_failure', N'U') IS NULL
  CREATE TABLE [dbo].[login_failure] (
    [id]         INT IDENTITY(1,1) NOT NULL,
    [identifier] NVARCHAR(320) NOT NULL,
    [client_ip]  NVARCHAR(64)  NULL,
    [provider]   NVARCHAR(20)  NOT NULL,
    [failed_at]  DATETIME2     NOT NULL CONSTRAINT [login_failure_failed_at_df] DEFAULT sysutcdatetime(),
    CONSTRAINT [login_failure_pkey] PRIMARY KEY CLUSTERED ([id])
  );
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_login_failure_identifier' AND object_id = OBJECT_ID(N'dbo.login_failure'))
  EXEC sp_executesql N'CREATE NONCLUSTERED INDEX [IX_login_failure_identifier] ON [dbo].[login_failure]([identifier], [failed_at])';
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_login_failure_client_ip' AND object_id = OBJECT_ID(N'dbo.login_failure'))
  EXEC sp_executesql N'CREATE NONCLUSTERED INDEX [IX_login_failure_client_ip] ON [dbo].[login_failure]([client_ip], [failed_at])';
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_login_failure_failed_at' AND object_id = OBJECT_ID(N'dbo.login_failure'))
  EXEC sp_executesql N'CREATE NONCLUSTERED INDEX [IX_login_failure_failed_at] ON [dbo].[login_failure]([failed_at])';

IF OBJECT_ID(N'dbo.login_lockout', N'U') IS NULL
  CREATE TABLE [dbo].[login_lockout] (
    [identifier]      NVARCHAR(320) NOT NULL,
    [id_user]         NVARCHAR(64)  NULL,
    [provider]        NVARCHAR(20)  NOT NULL,
    [failed_attempts] INT           NOT NULL,
    [locked_at]       DATETIME2     NOT NULL CONSTRAINT [login_lockout_locked_at_df] DEFAULT sysutcdatetime(),
    [locked_until]    DATETIME2     NULL,
    CONSTRAINT [login_lockout_pkey] PRIMARY KEY CLUSTERED ([identifier])
  );
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_login_lockout_user' AND object_id = OBJECT_ID(N'dbo.login_lockout'))
  EXEC sp_executesql N'CREATE NONCLUSTERED INDEX [IX_login_lockout_user] ON [dbo].[login_lockout]([id_user])';

IF OBJECT_ID(N'dbo.user_password_history', N'U') IS NULL
  CREATE TABLE [dbo].[user_password_history] (
    [id]            INT IDENTITY(1,1) NOT NULL,
    [id_user]       NVARCHAR(64)  NOT NULL,
    [password_hash] NVARCHAR(100) NOT NULL,
    [created_at]    DATETIME2     NOT NULL CONSTRAINT [user_password_history_created_at_df] DEFAULT sysutcdatetime(),
    [created_by]    NVARCHAR(320) NULL,
    CONSTRAINT [user_password_history_pkey] PRIMARY KEY CLUSTERED ([id])
  );
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_user_password_history_user' AND object_id = OBJECT_ID(N'dbo.user_password_history'))
  EXEC sp_executesql N'CREATE NONCLUSTERED INDEX [IX_user_password_history_user] ON [dbo].[user_password_history]([id_user], [created_at] DESC)';

IF OBJECT_ID(N'dbo.user_credential_state', N'U') IS NULL
  CREATE TABLE [dbo].[user_credential_state] (
    [id_user]              NVARCHAR(64) NOT NULL,
    [password_changed_at]  DATETIME2    NULL,
    [must_change_password] BIT          NOT NULL CONSTRAINT [user_credential_state_must_change_password_df] DEFAULT 0,
    [must_change_reason]   NVARCHAR(20) NULL,
    [updated_at]           DATETIME2    NOT NULL CONSTRAINT [user_credential_state_updated_at_df] DEFAULT sysutcdatetime(),
    CONSTRAINT [user_credential_state_pkey] PRIMARY KEY CLUSTERED ([id_user])
  );
IF OBJECT_ID(N'dbo.CK_user_credential_state_reason', N'C') IS NULL
  EXEC sp_executesql N'ALTER TABLE [dbo].[user_credential_state] ADD CONSTRAINT [CK_user_credential_state_reason] CHECK ([must_change_reason] IS NULL OR [must_change_reason] IN (N''first_login'', N''admin_reset''))';
/* DDL-BLOCK-END */

IF NOT EXISTS (SELECT 1 FROM [dbo].[security_setting] WHERE id = 1)
  EXEC sp_executesql N'INSERT INTO [dbo].[security_setting] ([id], [updated_by]) VALUES (1, N''script 2026-12-10-account-security-PROD'')';

-- Validation: 6 tables, 6 indexes, 2 CHECK constraints and exactly one settings row (locks and forced changes are only reported).
DECLARE @tables INT = (
  SELECT COUNT(*) FROM sys.tables
  WHERE schema_id = SCHEMA_ID(N'dbo')
    AND name IN (N'security_setting', N'security_setting_audit', N'login_failure', N'login_lockout', N'user_password_history', N'user_credential_state'));
DECLARE @indexes INT = (
  SELECT COUNT(*) FROM sys.indexes
  WHERE name IN (N'IX_security_setting_audit_changed_at', N'IX_login_failure_identifier', N'IX_login_failure_client_ip',
                 N'IX_login_failure_failed_at', N'IX_login_lockout_user', N'IX_user_password_history_user'));
DECLARE @checks INT = (
  SELECT COUNT(*) FROM sys.check_constraints WHERE name IN (N'CK_security_setting_single_row', N'CK_user_credential_state_reason'));
DECLARE @rows INT = (SELECT COUNT(*) FROM [dbo].[security_setting]);
DECLARE @locks INT = (SELECT COUNT(*) FROM [dbo].[login_lockout]);
DECLARE @forced INT = (SELECT COUNT(*) FROM [dbo].[user_credential_state] WHERE must_change_password = 1);

IF @tables <> 6 OR @indexes <> 6 OR @checks <> 2 OR @rows <> 1
BEGIN
  ROLLBACK TRANSACTION;
  DECLARE @msg NVARCHAR(400) = CONCAT(N'Account security validation failed: tables=', @tables, N' indexes=', @indexes,
    N' checks=', @checks, N' settings rows=', @rows, N' locks=', @locks, N' forced=', @forced, N'. Nothing was changed.');
  THROW 53221, @msg, 1;
END

COMMIT TRANSACTION;

SELECT DB_NAME() AS db, @tables AS tables_ok, @indexes AS indexes_ok, @checks AS checks_ok, @rows AS settings_rows, @locks AS active_locks, @forced AS forced_changes;
SELECT * FROM [dbo].[security_setting];
