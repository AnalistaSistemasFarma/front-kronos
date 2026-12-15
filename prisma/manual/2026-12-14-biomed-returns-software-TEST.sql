/*
  MANUAL PASS (TEST) — Biomedical engineering · returns and software version (2026-12-14).
  WHAT IT DOES (idempotent; existing data untouched): the SAME DDL block as
  prisma/migrations/20261214220000_biomed_returns_software/migration.sql (1 table and 4 NULL columns on dbo.biomed_equipo).
  ORDER: BEFORE the code. ROLLBACK: prisma/manual/2026-12-14-biomed-returns-software-rollback.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51970, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

SET XACT_ABORT ON;

-- Return reasons (FR-009): a list per company, edited in the module; a return always picks one.
IF OBJECT_ID(N'dbo.biomed_return_reason', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[biomed_return_reason] (
    [id_biomed_return_reason] INT NOT NULL IDENTITY(1,1),
    [id_company] INT NOT NULL,
    [label] NVARCHAR(200) NOT NULL,
    [sort_order] INT NOT NULL CONSTRAINT [biomed_return_reason_sort_order_df] DEFAULT 0,
    [active] BIT NOT NULL CONSTRAINT [biomed_return_reason_active_df] DEFAULT 1,
    [created_by] NVARCHAR(255) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [biomed_return_reason_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    [updated_by] NVARCHAR(255) NULL,
    [updated_at] DATETIME2 NULL,
    CONSTRAINT [biomed_return_reason_pkey] PRIMARY KEY CLUSTERED ([id_biomed_return_reason]),
    CONSTRAINT [biomed_return_reason_company_label_key] UNIQUE NONCLUSTERED ([id_company], [label])
  );
END;

-- Software version of each pump.
IF COL_LENGTH(N'dbo.biomed_equipo', N'software_version') IS NULL
  ALTER TABLE [dbo].[biomed_equipo] ADD [software_version] NVARCHAR(100) NULL; -- english-check-ignore: legacy table
-- Last return: reason, date and the customer it came back from (cleared when it goes back to stock).
IF COL_LENGTH(N'dbo.biomed_equipo', N'return_reason') IS NULL
  ALTER TABLE [dbo].[biomed_equipo] ADD [return_reason] NVARCHAR(200) NULL; -- english-check-ignore: legacy table
IF COL_LENGTH(N'dbo.biomed_equipo', N'returned_at') IS NULL
  ALTER TABLE [dbo].[biomed_equipo] ADD [returned_at] DATETIME2 NULL; -- english-check-ignore: legacy table
IF COL_LENGTH(N'dbo.biomed_equipo', N'returned_from_customer') IS NULL
  ALTER TABLE [dbo].[biomed_equipo] ADD [returned_from_customer] NVARCHAR(200) NULL; -- english-check-ignore: legacy table

/* DDL-BLOCK-END */

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.biomed_return_reason', N'U') AS reason_table, COL_LENGTH(N'dbo.biomed_equipo', N'software_version') AS software_col, COL_LENGTH(N'dbo.biomed_equipo', N'returned_from_customer') AS returned_from_col;
