/*
  MANUAL PASS (TEST) — SGC documentary · signer job title frozen with each electronic signature (2026-12-15).
  COD-12, URS-FLU-01 / 21 CFR 11.50: the signature shows name, job title ("cargo"), date/time and meaning.
  WHAT IT DOES (additive, idempotent; existing data untouched): creates sgc.signature_signer_job_title
  (one row per signature, written in the same transaction as the signature) and its insert-only trigger.
  sgc.signature itself is NOT altered (its insert-only trigger stays as is).
  ORDER: BEFORE the code (the code tolerates the table missing: the job title then falls back to the
  current cargo). ROLLBACK: prisma/manual/2026-12-15-sgc-signer-job-title-rollback.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB_PRUEBAS'
  THROW 51101, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

SET XACT_ABORT ON;

IF OBJECT_ID(N'sgc.signature', N'U') IS NULL
  THROW 51102, N'sgc.signature does not exist: apply the SGC signature migration first.', 1;

-- Job title of the signer at signing time (NULL = no cargo registered: shown as "Cargo no registrado").
IF OBJECT_ID(N'sgc.signature_signer_job_title', N'U') IS NULL
BEGIN
  CREATE TABLE [sgc].[signature_signer_job_title] (
    [id_signature] INT NOT NULL,
    [job_title] NVARCHAR(200) NULL,
    [recorded_at] DATETIME2 NOT NULL,
    CONSTRAINT [signature_signer_job_title_pkey] PRIMARY KEY CLUSTERED ([id_signature]),
    CONSTRAINT [signature_signer_job_title_signature_fkey] FOREIGN KEY ([id_signature]) REFERENCES [sgc].[signature]([id_signature])
  );
END;

IF OBJECT_ID(N'sgc.signature_signer_job_title_insert_only', N'TR') IS NULL
  EXEC sp_executesql N'CREATE TRIGGER [sgc].[signature_signer_job_title_insert_only] ON [sgc].[signature_signer_job_title] INSTEAD OF UPDATE, DELETE AS BEGIN SET NOCOUNT ON; THROW 51103, N''sgc.signature_signer_job_title is insert only: the job title of a signature never changes.'', 1; END';

/* DDL-BLOCK-END */

SELECT DB_NAME() AS db, OBJECT_ID(N'sgc.signature_signer_job_title', N'U') AS job_title_table, OBJECT_ID(N'sgc.signature_signer_job_title_insert_only', N'TR') AS insert_only_trigger;
