/*
  Dashboard TI - hardware extras (2026-12-01). Run AFTER the earlier it-dashboard
  scripts (needs asset_attachment from 2026-11-30-it-dashboard-asset-attachments.sql).
  1. asset_extra: useful life (straight-line monthly depreciation) and warranty months per asset.
  2. asset_supply_purchase: toner / cartridge purchases of printers (history).
  3. asset_port: ports of switches and DVRs (number, connected to, VLAN, status).
  4. asset_attachment.id_maintenance: evidence files of a maintenance.

  - Checks the database before any change (@expected_db).
  - Idempotent.
  - One transaction: COMMIT only if the validation passes, otherwise
    ROLLBACK + THROW. Never leaves a transaction open.

  PRUEBAS: already applied in KRONOSDB_PRUEBAS on 2026-12-01.
  PRODUCTION: change @expected_db to N'KRONOSDB'; run by the authorized
  operator (Nicolas Rivera or Cristian Baldion). Rollback at the end.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

DECLARE @expected_db sysname = N'KRONOSDB_PRUEBAS';   -- production: N'KRONOSDB'
DECLARE @current_db sysname = DB_NAME();
IF @current_db <> @expected_db
BEGIN
  RAISERROR(N'Wrong database: %s (expected %s). Nothing was changed.', 16, 1, @current_db, @expected_db);
  RETURN;
END;
IF OBJECT_ID(N'dbo.asset_attachment', N'U') IS NULL
BEGIN
  RAISERROR(N'Run 2026-11-30-it-dashboard-asset-attachments.sql first. Nothing was changed.', 16, 1);
  RETURN;
END;

BEGIN TRY
  BEGIN TRAN;

  IF OBJECT_ID(N'dbo.asset_extra', N'U') IS NULL
    EXEC (N'
      CREATE TABLE dbo.asset_extra (
        id_asset            int           NOT NULL CONSTRAINT PK_asset_extra PRIMARY KEY,
        useful_life_months  smallint      NULL CONSTRAINT CK_asset_extra_life CHECK (useful_life_months BETWEEN 1 AND 360),
        warranty_months     smallint      NULL CONSTRAINT CK_asset_extra_warranty CHECK (warranty_months BETWEEN 0 AND 240),
        updated_at          datetime2(0)  NOT NULL CONSTRAINT DF_asset_extra_updated_at DEFAULT SYSUTCDATETIME(),
        updated_by          nvarchar(320) NULL
      );');

  IF OBJECT_ID(N'dbo.asset_supply_purchase', N'U') IS NULL
    EXEC (N'
      CREATE TABLE dbo.asset_supply_purchase (
        id             int IDENTITY(1,1) NOT NULL CONSTRAINT PK_asset_supply_purchase PRIMARY KEY,
        id_asset       int            NOT NULL,
        purchase_date  date           NOT NULL,
        item           nvarchar(20)   NOT NULL CONSTRAINT CK_asset_supply_item CHECK (item IN (N''toner'', N''cartucho'', N''otro'')),
        reference      nvarchar(100)  NULL,
        quantity       int            NOT NULL CONSTRAINT CK_asset_supply_qty CHECK (quantity >= 1),
        cost           decimal(18,2)  NULL CONSTRAINT CK_asset_supply_cost CHECK (cost >= 0),
        provider       nvarchar(100)  NULL,
        notes          nvarchar(300)  NULL,
        created_at     datetime2(0)   NOT NULL CONSTRAINT DF_asset_supply_created_at DEFAULT SYSUTCDATETIME(),
        created_by     nvarchar(320)  NULL
      );
      CREATE INDEX IX_asset_supply_asset ON dbo.asset_supply_purchase (id_asset, purchase_date DESC);');

  IF OBJECT_ID(N'dbo.asset_port', N'U') IS NULL
    EXEC (N'
      CREATE TABLE dbo.asset_port (
        id            int IDENTITY(1,1) NOT NULL CONSTRAINT PK_asset_port PRIMARY KEY,
        id_asset      int            NOT NULL,
        port_number   nvarchar(20)   NOT NULL,
        connected_to  nvarchar(150)  NULL,
        vlan          nvarchar(50)   NULL,
        status        nvarchar(20)   NOT NULL CONSTRAINT CK_asset_port_status CHECK (status IN (N''ocupado'', N''libre'', N''danado'')),
        notes         nvarchar(300)  NULL,
        updated_at    datetime2(0)   NOT NULL CONSTRAINT DF_asset_port_updated_at DEFAULT SYSUTCDATETIME(),
        updated_by    nvarchar(320)  NULL,
        CONSTRAINT UQ_asset_port UNIQUE (id_asset, port_number)
      );');

  IF COL_LENGTH(N'dbo.asset_attachment', N'id_maintenance') IS NULL
    EXEC (N'ALTER TABLE dbo.asset_attachment ADD id_maintenance int NULL;');

  IF OBJECT_ID(N'dbo.asset_extra', N'U') IS NULL OR OBJECT_ID(N'dbo.asset_supply_purchase', N'U') IS NULL
     OR OBJECT_ID(N'dbo.asset_port', N'U') IS NULL OR COL_LENGTH(N'dbo.asset_attachment', N'id_maintenance') IS NULL
  BEGIN
    ROLLBACK TRAN;
    THROW 50001, N'Validation failed. Everything was rolled back.', 1;
  END;

  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.asset_extra') AS asset_extra, OBJECT_ID(N'dbo.asset_supply_purchase') AS supplies,
  OBJECT_ID(N'dbo.asset_port') AS ports, COL_LENGTH(N'dbo.asset_attachment', N'id_maintenance') AS id_maintenance;

/* ---------------------------------------------------------------------------
   ROLLBACK

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  BEGIN TRAN;
  ALTER TABLE dbo.asset_attachment DROP COLUMN id_maintenance;
  DROP TABLE IF EXISTS dbo.asset_port;
  DROP TABLE IF EXISTS dbo.asset_supply_purchase;
  DROP TABLE IF EXISTS dbo.asset_extra;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
--------------------------------------------------------------------------- */
