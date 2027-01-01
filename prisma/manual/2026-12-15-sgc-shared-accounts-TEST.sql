/*
  MANUAL PASS (TEST) — SGC · shared (non-personal) accounts are read-only (2026-12-15, COD-09 / URS-ACC-01).
  WHAT IT DOES (additive, idempotent; existing data untouched): creates sgc.shared_account (per-company list of
  shared/generic emails, managed by Quality in SGC configuration) and its guard trigger (no delete; only deactivate).
  ORDER: BEFORE the code. HOW: Node script with `mssql` or SSMS, with a COPY_ONLY backup first.
  REVERSAL: prisma/manual/2026-12-15-sgc-shared-accounts-rollback.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51592, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

SET XACT_ABORT ON;

-- Shared (non-personal) accounts of each company in the SGC (COD-09, URS-ACC-01): read-only in the SGC.
-- Insert-only history: a row is never deleted; it only goes from active to inactive (who, when and why).
IF OBJECT_ID(N'sgc.shared_account', N'U') IS NULL
BEGIN
  CREATE TABLE [sgc].[shared_account] (
    [id_shared_account] INT NOT NULL IDENTITY(1,1),
    [id_company] INT NOT NULL,
    [email] NVARCHAR(255) NOT NULL,
    [reason] NVARCHAR(1000) NOT NULL,
    [is_active] BIT NOT NULL CONSTRAINT [sgc_shared_account_is_active_df] DEFAULT 1,
    [created_by] NVARCHAR(255) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [sgc_shared_account_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    [deactivated_by] NVARCHAR(255) NULL,
    [deactivated_at] DATETIME2 NULL,
    [deactivation_reason] NVARCHAR(1000) NULL,
    CONSTRAINT [sgc_shared_account_pkey] PRIMARY KEY CLUSTERED ([id_shared_account]),
    CONSTRAINT [sgc_shared_account_company_fk] FOREIGN KEY ([id_company]) REFERENCES [sgc].[company_config]([id_company]),
    CONSTRAINT [sgc_shared_account_email_ck] CHECK ([email] = LOWER(LTRIM(RTRIM([email]))) AND [email] LIKE N'%_@_%')
  );
  EXEC sp_executesql N'CREATE UNIQUE NONCLUSTERED INDEX [sgc_shared_account_active_uq] ON [sgc].[shared_account]([id_company], [email]) WHERE [is_active] = 1';
  CREATE NONCLUSTERED INDEX [sgc_shared_account_email_idx] ON [sgc].[shared_account]([email], [is_active]);
END;

IF OBJECT_ID(N'sgc.shared_account_guard', N'TR') IS NULL
  EXEC sp_executesql N'CREATE TRIGGER [sgc].[shared_account_guard] ON [sgc].[shared_account] AFTER UPDATE, DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM inserted) AND EXISTS (SELECT 1 FROM deleted)
    THROW 51596, N''Una cuenta compartida no se borra: desactívela con su motivo.'', 1;
  IF UPDATE(id_company) OR UPDATE(email) OR UPDATE(reason) OR UPDATE(created_by) OR UPDATE(created_at)
     OR EXISTS (SELECT 1 FROM deleted WHERE is_active = 0)
     OR EXISTS (SELECT 1 FROM inserted WHERE is_active = 1 OR deactivated_by IS NULL OR deactivated_at IS NULL OR deactivation_reason IS NULL)
    THROW 51597, N''Una cuenta compartida solo se desactiva (quién, cuándo y por qué); el historial no se modifica.'', 1;
END';

SELECT DB_NAME() AS db, OBJECT_ID(N'sgc.shared_account', N'U') AS shared_account_table, OBJECT_ID(N'sgc.shared_account_guard', N'TR') AS guard_trigger;
