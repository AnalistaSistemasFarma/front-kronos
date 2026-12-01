/*
  MANUAL PASS (TEST) — Biomedical engineering · spare parts and supplies (2026-11-26).
  WHAT IT DOES (idempotent; existing data untouched): the SAME DDL block as prisma/migrations/20261126190000_biomed_spare_parts/migration.sql.
  ORDER: BEFORE the code. HOW: Node script with `mssql` or SSMS, with a COPY_ONLY backup first.
  REVERSAL: prisma/manual/2026-11-26-biomed-spare-parts-rollback.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51597, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

SET XACT_ABORT ON;

-- Spare parts and supplies of biomedical engineering (inventory SEPARATE from equipment and devices).
IF OBJECT_ID(N'dbo.biomed_spare_part', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[biomed_spare_part] (
    [id_biomed_spare_part] INT NOT NULL IDENTITY(1,1),
    [id_company] INT NOT NULL,
    [kind] NVARCHAR(20) NOT NULL,
    [code] NVARCHAR(50) NULL,
    [name] NVARCHAR(200) NOT NULL,
    [unit] NVARCHAR(30) NOT NULL CONSTRAINT [biomed_spare_part_unit_df] DEFAULT N'unidad',
    [compatible_model] NVARCHAR(150) NULL,
    [location] NVARCHAR(100) NULL,
    [stock] DECIMAL(18,2) NOT NULL CONSTRAINT [biomed_spare_part_stock_df] DEFAULT 0,
    [min_stock] DECIMAL(18,2) NULL,
    [item_code_sap] NVARCHAR(50) NULL,
    [active] BIT NOT NULL CONSTRAINT [biomed_spare_part_active_df] DEFAULT 1,
    [created_by] NVARCHAR(255) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [biomed_spare_part_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    [updated_by] NVARCHAR(255) NULL,
    [updated_at] DATETIME2 NULL,
    CONSTRAINT [biomed_spare_part_pkey] PRIMARY KEY CLUSTERED ([id_biomed_spare_part]),
    CONSTRAINT [biomed_spare_part_kind_ck] CHECK ([kind] IN (N'spare_part', N'supply')),
    CONSTRAINT [biomed_spare_part_stock_ck] CHECK ([stock] >= 0 AND ([min_stock] IS NULL OR [min_stock] >= 0))
  );
  CREATE NONCLUSTERED INDEX [biomed_spare_part_company_kind_idx] ON [dbo].[biomed_spare_part]([id_company], [kind]);
END;

-- Movements (in, out, adjustment): insert only. An «out» can be linked to the equipment where the part was used.
IF OBJECT_ID(N'dbo.biomed_spare_part_movement', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[biomed_spare_part_movement] (
    [id_biomed_spare_part_movement] INT NOT NULL IDENTITY(1,1),
    [id_company] INT NOT NULL,
    [id_biomed_spare_part] INT NOT NULL,
    [kind] NVARCHAR(20) NOT NULL,
    [quantity] DECIMAL(18,2) NOT NULL,
    [resulting_stock] DECIMAL(18,2) NOT NULL,
    [equipment_id] INT NULL,
    [reference] NVARCHAR(100) NULL,
    [notes] NVARCHAR(1000) NULL,
    [actor_email] NVARCHAR(255) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [biomed_spare_part_movement_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [biomed_spare_part_movement_pkey] PRIMARY KEY CLUSTERED ([id_biomed_spare_part_movement]),
    CONSTRAINT [biomed_spare_part_movement_kind_ck] CHECK ([kind] IN (N'in', N'out', N'adjustment'))
  );
  CREATE NONCLUSTERED INDEX [biomed_spare_part_movement_part_idx] ON [dbo].[biomed_spare_part_movement]([id_biomed_spare_part], [created_at]);
  CREATE NONCLUSTERED INDEX [biomed_spare_part_movement_equipment_idx] ON [dbo].[biomed_spare_part_movement]([equipment_id]);
END;

IF OBJECT_ID(N'dbo.biomed_spare_part_movement_insert_only', N'TR') IS NULL
  EXEC sp_executesql N'CREATE TRIGGER [dbo].[biomed_spare_part_movement_insert_only] ON [dbo].[biomed_spare_part_movement] AFTER UPDATE, DELETE AS BEGIN SET NOCOUNT ON; THROW 51596, N''Los movimientos de repuestos e insumos no se cambian ni se borran.'', 1; END';

/* DDL-BLOCK-END */

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.biomed_spare_part', N'U') AS biomed_spare_part, OBJECT_ID(N'dbo.biomed_spare_part_movement', N'U') AS movement, OBJECT_ID(N'dbo.biomed_spare_part_movement_insert_only', N'TR') AS insert_only_trigger;
