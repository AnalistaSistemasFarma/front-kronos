/*
  MANUAL PASS (TEST) — SGC documentary · personal signature password for Microsoft users (2026-12-15).
  COD-15, URS-FIR-02: users who log in with Microsoft (Entra ID, no local password) re-authenticate at
  signing with a personal signature password (bcrypt hash, never the clear text).
  WHAT IT DOES (additive, idempotent; existing data untouched): creates sgc.signature_password and its
  insert-only trigger. Every set / change / reset is a NEW row (the latest row of the person is the
  current one; a reset row has password_hash NULL), so the history is never lost.
  ORDER: BEFORE the code. ROLLBACK: prisma/manual/2026-12-15-sgc-signature-password-rollback.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB_PRUEBAS'
  THROW 51111, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

SET XACT_ABORT ON;

IF SCHEMA_ID(N'sgc') IS NULL
  THROW 51112, N'Schema sgc does not exist: apply the SGC migrations first.', 1;

IF OBJECT_ID(N'sgc.signature_password', N'U') IS NULL
BEGIN
  CREATE TABLE [sgc].[signature_password] (
    [id_signature_password] INT NOT NULL IDENTITY(1,1),
    [user_email] NVARCHAR(255) NOT NULL,
    -- bcrypt hash; NULL = reset (the person must define a new one before signing).
    [password_hash] NVARCHAR(100) NULL,
    -- set | change | reset
    [action] NVARCHAR(20) NOT NULL,
    [created_by] NVARCHAR(255) NOT NULL,
    [created_at] DATETIME2 NOT NULL,
    [ip] NVARCHAR(64) NULL,
    [user_agent] NVARCHAR(400) NULL,
    CONSTRAINT [signature_password_pkey] PRIMARY KEY CLUSTERED ([id_signature_password]),
    CONSTRAINT [signature_password_action_ck] CHECK ([action] IN (N'set', N'change', N'reset'))
  );
  CREATE NONCLUSTERED INDEX [signature_password_user_idx] ON [sgc].[signature_password]([user_email], [id_signature_password]);
END;

IF OBJECT_ID(N'sgc.signature_password_insert_only', N'TR') IS NULL
  EXEC sp_executesql N'CREATE TRIGGER [sgc].[signature_password_insert_only] ON [sgc].[signature_password] INSTEAD OF UPDATE, DELETE AS BEGIN SET NOCOUNT ON; THROW 51113, N''sgc.signature_password is insert only: a change or reset is a new row.'', 1; END';

/* DDL-BLOCK-END */

SELECT DB_NAME() AS db, OBJECT_ID(N'sgc.signature_password', N'U') AS signature_password_table, OBJECT_ID(N'sgc.signature_password_insert_only', N'TR') AS insert_only_trigger;
