/*
  MANUAL PASS (TEST) — SGC · signed periodic review of the audit trail (2026-12-15, COD-11, URS-AUD-03/05).
  WHAT IT DOES (additive, idempotent; existing data untouched): creates table sgc.audit_review
  (one row per signed review of the company audit trail) and its insert-only trigger
  sgc.audit_review_solo_insercion (same rule as sgc.audit_log).
  The code reads and writes it with parameterized raw SQL (it is NOT in schema.prisma).
  ORDER: BEFORE the code. One transaction with automatic validation: if the table,
  its index and its trigger are not all present at the end, ROLLBACK and THROW; otherwise COMMIT.
  ROLLBACK: prisma/manual/2026-12-15-sgc-audit-review-rollback.sql
*/

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
BEGIN
  RAISERROR(N'Unexpected database: this script is only for KRONOSDB_PRUEBAS (or the CI database kronos_ci).', 16, 1);
  RETURN;
END;

-- Controlled change of the sgc schema (logged in sgc.ddl_event_log; DROP/ALTER are refused without it).
EXEC sp_set_session_context N'sgc_ddl_autorizado', 1;
EXEC sp_set_session_context N'sgc_ddl_motivo', N'SGC validation COD-11 (2026-12-15): signed periodic review table sgc.audit_review and its insert-only trigger.';

BEGIN TRAN;

IF OBJECT_ID(N'sgc.audit_review', N'U') IS NULL
BEGIN
  CREATE TABLE [sgc].[audit_review] (
    [id_audit_review] INT IDENTITY(1,1) NOT NULL,
    [id_company] INT NOT NULL,
    [period_from] DATE NOT NULL,
    [period_to] DATE NOT NULL,
    [reviewer_email] NVARCHAR(255) NOT NULL,
    [reviewer_name] NVARCHAR(255) NULL,
    [observations] NVARCHAR(4000) NOT NULL,
    [conclusion] NVARCHAR(2000) NOT NULL,
    [events_count] INT NOT NULL,
    [events_sha256] CHAR(64) NOT NULL,
    [consent_version] NVARCHAR(60) NOT NULL,
    [signature_hash] CHAR(64) NOT NULL,
    [reviewed_at] DATETIME2(3) NOT NULL,
    [ip] NVARCHAR(64) NULL,
    [user_agent] NVARCHAR(400) NULL,
    CONSTRAINT [audit_review_pkey] PRIMARY KEY CLUSTERED ([id_audit_review]),
    CONSTRAINT [audit_review_period_ck] CHECK ([period_to] >= [period_from]),
    CONSTRAINT [audit_review_id_company_fkey] FOREIGN KEY ([id_company]) REFERENCES [sgc].[company_config] ([id_company])
  );
  CREATE NONCLUSTERED INDEX [audit_review_id_company_reviewed_at_idx] ON [sgc].[audit_review]([id_company], [reviewed_at]);
END;

-- Insert-only, like sgc.audit_log: a signed review is never changed nor deleted.
IF OBJECT_ID(N'[sgc].[audit_review_solo_insercion]', N'TR') IS NULL
  EXEC sp_executesql N'CREATE TRIGGER [sgc].[audit_review_solo_insercion]
ON [sgc].[audit_review]
INSTEAD OF UPDATE, DELETE
AS
BEGIN
  SET NOCOUNT ON;
  THROW 51880, N''sgc.audit_review es de solo inserción: una revisión firmada del registro de auditoría no se modifica ni se borra.'', 1;
END';

-- Automatic validation: table, index, period CHECK, company FK and trigger, or nothing.
IF OBJECT_ID(N'sgc.audit_review', N'U') IS NULL
   OR OBJECT_ID(N'[sgc].[audit_review_solo_insercion]', N'TR') IS NULL
   OR OBJECT_ID(N'[sgc].[audit_review_period_ck]', N'C') IS NULL
   OR OBJECT_ID(N'[sgc].[audit_review_id_company_fkey]', N'F') IS NULL
   OR NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'sgc.audit_review') AND name = N'audit_review_id_company_reviewed_at_idx')
BEGIN
  ROLLBACK TRAN;
  THROW 51882, N'sgc.audit_review was not fully created (table, index, check, FK or trigger missing): rolled back.', 1;
END;

COMMIT TRAN;

EXEC sp_set_session_context N'sgc_ddl_autorizado', NULL;
EXEC sp_set_session_context N'sgc_ddl_motivo', NULL;

SELECT DB_NAME() AS db, OBJECT_ID(N'sgc.audit_review', N'U') AS audit_review, OBJECT_ID(N'[sgc].[audit_review_solo_insercion]', N'TR') AS audit_review_trigger;
