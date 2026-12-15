/*
  Migration: BIOMEDICAL ENGINEERING · RETURNS AND SOFTWARE VERSION (2026-12-14; CCAA meeting with Juan Mora and Byron Guerrero).
  Return reasons table, «devuelto» status data and the software version of each pump. ADDITIVE and IDEMPOTENT. ⚠️ BEFORE the code.

  DDL-BLOCK-START (the TEST and PROD manual scripts repeat this block verbatim;
  lib/biomedica/__tests__/returns.test.ts checks they stay equal).
*/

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
