/*
  MANUAL STEP (TEST) — Virtual warehouses: schema. 2026-12-11.
  DATABASE: KRONOSDB_PRUEBAS (the script stops on any other database; kronos_ci is the CI database).
  Requested by Nicolás Rivera, SynerLink prod conversation 1, message 51903.

  WHAT IT DOES (idempotent; it only creates what is missing). Six NEW tables, no change to existing ones:
  warehouse, warehouse_plan, warehouse_zone, warehouse_zone_document, warehouse_rack, warehouse_route.
  The DDL block is a verbatim copy of prisma/migrations/20261211190000_virtual_warehouses/migration.sql.

  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, automatic validation
  (ROLLBACK + THROW on mismatch; COMMIT otherwise). Data and the subprocess: 2026-12-11-virtual-warehouses-seed-TEST.sql.
  ROLLBACK: prisma/manual/2026-12-11-virtual-warehouses-rollback.sql (only AFTER the code is rolled back).
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53301, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

BEGIN TRANSACTION;

/* DDL-BLOCK-START */
IF OBJECT_ID(N'dbo.warehouse', N'U') IS NULL
  CREATE TABLE [dbo].[warehouse] (
    [id_warehouse]  INT NOT NULL IDENTITY(1,1),
    [id_company]    INT NOT NULL,
    [code]          NVARCHAR(40) NOT NULL,
    [name]          NVARCHAR(200) NOT NULL,
    [address]       NVARCHAR(300) NULL,
    [city]          NVARCHAR(100) NULL,
    [plan_scale]    NVARCHAR(20) NULL,
    [outline]       NVARCHAR(MAX) NOT NULL CONSTRAINT [warehouse_outline_ck] CHECK (ISJSON([outline]) = 1),
    [wall_height_m] FLOAT(53) NOT NULL CONSTRAINT [warehouse_wall_height_m_df] DEFAULT 8
                    CONSTRAINT [warehouse_wall_height_ck] CHECK ([wall_height_m] > 0 AND [wall_height_m] <= 30),
    [notes]         NVARCHAR(2000) NULL,
    [is_active]     BIT NOT NULL CONSTRAINT [warehouse_is_active_df] DEFAULT 1,
    [created_by]    NVARCHAR(255) NULL,
    [created_at]    DATETIME2 NOT NULL CONSTRAINT [warehouse_created_at_df] DEFAULT SYSUTCDATETIME(),
    [updated_at]    DATETIME2 NOT NULL CONSTRAINT [warehouse_updated_at_df] DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [warehouse_pkey] PRIMARY KEY CLUSTERED ([id_warehouse]),
    CONSTRAINT [warehouse_company_code_uq] UNIQUE NONCLUSTERED ([id_company], [code])
  );

IF OBJECT_ID(N'dbo.warehouse_plan', N'U') IS NULL
  CREATE TABLE [dbo].[warehouse_plan] (
    [id_plan]         INT NOT NULL IDENTITY(1,1),
    [id_warehouse]    INT NOT NULL,
    [code]            NVARCHAR(40) NOT NULL,
    [title]           NVARCHAR(200) NOT NULL,
    [kind]            NVARCHAR(20) NOT NULL
                      CONSTRAINT [warehouse_plan_kind_ck] CHECK ([kind] IN (N'architectural', N'route', N'sketch_3d', N'other')),
    [plan_scale]      NVARCHAR(20) NULL,
    [plan_date]       DATE NULL,
    [file_name]       NVARCHAR(260) NULL,
    [storage_item_id] NVARCHAR(200) NULL,
    [id_sgc_document] INT NULL,
    [sort_order]      INT NOT NULL CONSTRAINT [warehouse_plan_sort_order_df] DEFAULT 0,
    CONSTRAINT [warehouse_plan_pkey] PRIMARY KEY CLUSTERED ([id_plan]),
    CONSTRAINT [warehouse_plan_warehouse_fk] FOREIGN KEY ([id_warehouse]) REFERENCES [dbo].[warehouse] ([id_warehouse]) ON DELETE CASCADE ON UPDATE NO ACTION
  );

IF OBJECT_ID(N'dbo.warehouse_zone', N'U') IS NULL
  CREATE TABLE [dbo].[warehouse_zone] (
    [id_zone]          INT NOT NULL IDENTITY(1,1),
    [id_warehouse]     INT NOT NULL,
    [zone_number]      INT NOT NULL CONSTRAINT [warehouse_zone_number_ck] CHECK ([zone_number] BETWEEN 1 AND 999),
    [name]             NVARCHAR(200) NOT NULL,
    [category]         NVARCHAR(40) NOT NULL
                       CONSTRAINT [warehouse_zone_category_ck] CHECK ([category] IN (N'medical_devices', N'medicines', N'returns_rejections', N'quality_inspection', N'controlled_high_cost', N'cold_chain', N'conditioning', N'offices_services', N'general_storage')),
    [color]            NVARCHAR(7) NOT NULL CONSTRAINT [warehouse_zone_color_ck] CHECK ([color] LIKE N'#[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]'),
    [polygon]          NVARCHAR(MAX) NOT NULL CONSTRAINT [warehouse_zone_polygon_ck] CHECK (ISJSON([polygon]) = 1),
    [height_m]         FLOAT(53) NOT NULL CONSTRAINT [warehouse_zone_height_m_df] DEFAULT 0
                       CONSTRAINT [warehouse_zone_height_ck] CHECK ([height_m] >= 0 AND [height_m] <= 30),
    [temperature]      NVARCHAR(100) NULL,
    [conditions]       NVARCHAR(500) NULL,
    [responsible_area] NVARCHAR(150) NULL,
    [notes]            NVARCHAR(1000) NULL,
    [is_approximate]   BIT NOT NULL CONSTRAINT [warehouse_zone_is_approximate_df] DEFAULT 0,
    [updated_at]       DATETIME2 NOT NULL CONSTRAINT [warehouse_zone_updated_at_df] DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [warehouse_zone_pkey] PRIMARY KEY CLUSTERED ([id_zone]),
    CONSTRAINT [warehouse_zone_number_uq] UNIQUE NONCLUSTERED ([id_warehouse], [zone_number]),
    CONSTRAINT [warehouse_zone_warehouse_fk] FOREIGN KEY ([id_warehouse]) REFERENCES [dbo].[warehouse] ([id_warehouse]) ON DELETE CASCADE ON UPDATE NO ACTION
  );

IF OBJECT_ID(N'dbo.warehouse_zone_document', N'U') IS NULL
  CREATE TABLE [dbo].[warehouse_zone_document] (
    [id_zone_document] INT NOT NULL IDENTITY(1,1),
    [id_zone]          INT NOT NULL,
    [id_document]      INT NOT NULL,
    [label]            NVARCHAR(200) NULL,
    CONSTRAINT [warehouse_zone_document_pkey] PRIMARY KEY CLUSTERED ([id_zone_document]),
    CONSTRAINT [warehouse_zone_document_uq] UNIQUE NONCLUSTERED ([id_zone], [id_document]),
    CONSTRAINT [warehouse_zone_document_zone_fk] FOREIGN KEY ([id_zone]) REFERENCES [dbo].[warehouse_zone] ([id_zone]) ON DELETE CASCADE ON UPDATE NO ACTION
  );

IF OBJECT_ID(N'dbo.warehouse_rack', N'U') IS NULL
  CREATE TABLE [dbo].[warehouse_rack] (
    [id_rack]        INT NOT NULL IDENTITY(1,1),
    [id_warehouse]   INT NOT NULL,
    [code]           NVARCHAR(40) NOT NULL,
    [name]           NVARCHAR(200) NOT NULL,
    [category]       NVARCHAR(40) NOT NULL
                     CONSTRAINT [warehouse_rack_category_ck] CHECK ([category] IN (N'medical_devices', N'medicines', N'returns_rejections', N'quality_inspection', N'controlled_high_cost', N'cold_chain', N'conditioning', N'offices_services', N'general_storage')),
    [color]          NVARCHAR(7) NULL,
    [x_m]            FLOAT(53) NOT NULL,
    [z_m]            FLOAT(53) NOT NULL,
    [width_m]        FLOAT(53) NOT NULL,
    [depth_m]        FLOAT(53) NOT NULL,
    [height_m]       FLOAT(53) NOT NULL,
    [rotation_deg]   FLOAT(53) NOT NULL CONSTRAINT [warehouse_rack_rotation_deg_df] DEFAULT 0,
    [levels]         INT NOT NULL CONSTRAINT [warehouse_rack_levels_df] DEFAULT 1,
    [notes]          NVARCHAR(1000) NULL,
    [is_approximate] BIT NOT NULL CONSTRAINT [warehouse_rack_is_approximate_df] DEFAULT 0,
    CONSTRAINT [warehouse_rack_pkey] PRIMARY KEY CLUSTERED ([id_rack]),
    CONSTRAINT [warehouse_rack_code_uq] UNIQUE NONCLUSTERED ([id_warehouse], [code]),
    CONSTRAINT [warehouse_rack_size_ck] CHECK ([width_m] > 0 AND [depth_m] > 0 AND [height_m] > 0 AND [height_m] <= 30 AND [levels] BETWEEN 1 AND 20),
    CONSTRAINT [warehouse_rack_warehouse_fk] FOREIGN KEY ([id_warehouse]) REFERENCES [dbo].[warehouse] ([id_warehouse]) ON DELETE CASCADE ON UPDATE NO ACTION
  );

IF OBJECT_ID(N'dbo.warehouse_route', N'U') IS NULL
  CREATE TABLE [dbo].[warehouse_route] (
    [id_route]       INT NOT NULL IDENTITY(1,1),
    [id_warehouse]   INT NOT NULL,
    [route_type]     NVARCHAR(30) NOT NULL
                     CONSTRAINT [warehouse_route_type_ck] CHECK ([route_type] IN (N'returns', N'receiving', N'conditioning_inbound', N'rejection', N'finished_goods', N'personnel')),
    [name]           NVARCHAR(200) NOT NULL,
    [color]          NVARCHAR(7) NOT NULL CONSTRAINT [warehouse_route_color_ck] CHECK ([color] LIKE N'#[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]'),
    [points]         NVARCHAR(MAX) NOT NULL CONSTRAINT [warehouse_route_points_ck] CHECK (ISJSON([points]) = 1),
    [description]    NVARCHAR(1000) NULL,
    [sort_order]     INT NOT NULL CONSTRAINT [warehouse_route_sort_order_df] DEFAULT 0,
    [is_approximate] BIT NOT NULL CONSTRAINT [warehouse_route_is_approximate_df] DEFAULT 0,
    CONSTRAINT [warehouse_route_pkey] PRIMARY KEY CLUSTERED ([id_route]),
    CONSTRAINT [warehouse_route_warehouse_fk] FOREIGN KEY ([id_warehouse]) REFERENCES [dbo].[warehouse] ([id_warehouse]) ON DELETE CASCADE ON UPDATE NO ACTION
  );

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'warehouse_plan_warehouse_idx' AND object_id = OBJECT_ID(N'dbo.warehouse_plan'))
  CREATE INDEX [warehouse_plan_warehouse_idx] ON [dbo].[warehouse_plan] ([id_warehouse]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'warehouse_route_warehouse_idx' AND object_id = OBJECT_ID(N'dbo.warehouse_route'))
  CREATE INDEX [warehouse_route_warehouse_idx] ON [dbo].[warehouse_route] ([id_warehouse]);
/* DDL-BLOCK-END */

-- Automatic validation: the six tables, their foreign keys and checks must exist, or nothing is kept.
DECLARE @tables INT = (SELECT COUNT(*) FROM sys.tables WHERE schema_id = SCHEMA_ID(N'dbo') AND name IN (
  N'warehouse', N'warehouse_plan', N'warehouse_zone', N'warehouse_zone_document', N'warehouse_rack', N'warehouse_route'));
DECLARE @fks INT = (SELECT COUNT(*) FROM sys.foreign_keys WHERE name IN (
  N'warehouse_plan_warehouse_fk', N'warehouse_zone_warehouse_fk', N'warehouse_zone_document_zone_fk', N'warehouse_rack_warehouse_fk', N'warehouse_route_warehouse_fk'));
DECLARE @checks INT = (SELECT COUNT(*) FROM sys.check_constraints WHERE name IN (
  N'warehouse_outline_ck', N'warehouse_zone_category_ck', N'warehouse_zone_polygon_ck', N'warehouse_route_type_ck', N'warehouse_route_points_ck', N'warehouse_rack_size_ck'));
IF @tables <> 6 OR @fks <> 5 OR @checks <> 6
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53302, N'Validation failed: the virtual warehouse tables, foreign keys or checks are not complete.', 1;
END

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database], @tables AS warehouse_tables, @fks AS warehouse_fks, @checks AS warehouse_checks, @@TRANCOUNT AS open_transactions;
