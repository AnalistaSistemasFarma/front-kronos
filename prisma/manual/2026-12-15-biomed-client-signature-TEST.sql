/*
  MANUAL PASS (TEST) — Biomedical engineering · customer signature of the maintenance reports (2026-12-15).
  WHAT IT DOES (idempotent; existing data untouched): the SAME DDL block as
  prisma/migrations/20261215170000_biomed_client_signature/migration.sql (2 tables and 1 trigger in dbo).
  ORDER: BEFORE the code. ROLLBACK: prisma/manual/2026-12-15-biomed-client-signature-rollback.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51991, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

SET XACT_ABORT ON;

-- Customer signature of a visit: one signature for all the maintenance reports of that visit (insert only).
IF OBJECT_ID(N'dbo.biomed_client_signature', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[biomed_client_signature] (
    [id_biomed_client_signature] INT NOT NULL IDENTITY(1,1),
    [id_company] INT NOT NULL,
    [customer] NVARCHAR(200) NULL,
    [signer_name] NVARCHAR(200) NOT NULL,
    [signer_document] NVARCHAR(50) NULL,
    [signer_role] NVARCHAR(120) NULL,
    [signer_email] NVARCHAR(320) NULL,
    [signature_png] NVARCHAR(MAX) NOT NULL,
    [signed_at] DATETIME2 NOT NULL CONSTRAINT [biomed_client_signature_signed_at_df] DEFAULT CURRENT_TIMESTAMP,
    [created_by] NVARCHAR(255) NOT NULL,
    [ip] NVARCHAR(100) NULL,
    CONSTRAINT [biomed_client_signature_pkey] PRIMARY KEY CLUSTERED ([id_biomed_client_signature])
  );
  CREATE NONCLUSTERED INDEX [biomed_client_signature_company_idx] ON [dbo].[biomed_client_signature]([id_company], [signed_at]);
END;

-- Maintenance reports covered by a signature: a maintenance is signed once.
IF OBJECT_ID(N'dbo.biomed_client_signature_item', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[biomed_client_signature_item] (
    [id_biomed_client_signature_item] INT NOT NULL IDENTITY(1,1),
    [id_biomed_client_signature] INT NOT NULL,
    [maintenance_id] INT NOT NULL,
    CONSTRAINT [biomed_client_signature_item_pkey] PRIMARY KEY CLUSTERED ([id_biomed_client_signature_item]),
    CONSTRAINT [biomed_client_signature_item_maintenance_key] UNIQUE NONCLUSTERED ([maintenance_id])
  );
  CREATE NONCLUSTERED INDEX [biomed_client_signature_item_signature_idx] ON [dbo].[biomed_client_signature_item]([id_biomed_client_signature]);
END;

IF OBJECT_ID(N'dbo.biomed_client_signature_insert_only', N'TR') IS NULL
  EXEC sp_executesql N'CREATE TRIGGER [dbo].[biomed_client_signature_insert_only] ON [dbo].[biomed_client_signature] AFTER UPDATE, DELETE AS BEGIN SET NOCOUNT ON; THROW 51990, N''Una firma del cliente no se cambia ni se borra.'', 1; END';

/* DDL-BLOCK-END */

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.biomed_client_signature', N'U') AS signature_table, OBJECT_ID(N'dbo.biomed_client_signature_item', N'U') AS item_table;
