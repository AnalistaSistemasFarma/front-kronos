-- PRODUCTION. Run only after the TEST version was validated (KRONOSDB_PRUEBAS).
-- Molecules, item mappings and tenders for the export clarification forecast.
-- Additive and idempotent. Rollback: 2026-12-28-export-forecast-rollback.sql
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() = N'KRONOSDB_PRUEBAS'
  THROW 51450, N'Wrong database: use the TEST script on the test database.', 1;

BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.export_forecast_molecule', N'U') IS NULL
    CREATE TABLE dbo.export_forecast_molecule (
      id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_export_forecast_molecule PRIMARY KEY,
      name NVARCHAR(150) NOT NULL CONSTRAINT UQ_export_forecast_molecule_name UNIQUE,
      unit NVARCHAR(20) NOT NULL,
      inventory DECIMAL(18,4) NOT NULL,
      in_production DECIMAL(18,4) NOT NULL,
      updated_by NVARCHAR(255) NOT NULL,
      updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_export_forecast_molecule_updated DEFAULT (SYSUTCDATETIME()),
      CONSTRAINT CK_export_forecast_molecule_stock CHECK (inventory >= 0 AND in_production >= 0)
    );

  IF OBJECT_ID(N'dbo.export_forecast_item', N'U') IS NULL
    CREATE TABLE dbo.export_forecast_item (
      item_code NVARCHAR(100) NOT NULL CONSTRAINT PK_export_forecast_item PRIMARY KEY,
      molecule_id INT NOT NULL CONSTRAINT FK_export_forecast_item_molecule REFERENCES dbo.export_forecast_molecule(id),
      content_per_unit DECIMAL(18,6) NOT NULL,
      updated_by NVARCHAR(255) NOT NULL,
      updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_export_forecast_item_updated DEFAULT (SYSUTCDATETIME()),
      CONSTRAINT CK_export_forecast_item_content CHECK (content_per_unit > 0)
    );

  IF OBJECT_ID(N'dbo.export_forecast_tender', N'U') IS NULL
    CREATE TABLE dbo.export_forecast_tender (
      id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_export_forecast_tender PRIMARY KEY,
      tender_number NVARCHAR(100) NOT NULL,
      customer NVARCHAR(255) NOT NULL,
      country NVARCHAR(100) NOT NULL,
      item_code NVARCHAR(100) NOT NULL,
      quantity DECIMAL(18,4) NOT NULL,
      forecast_month CHAR(7) NOT NULL,
      status NVARCHAR(20) NOT NULL,
      probability DECIMAL(5,2) NULL,
      linked_request_id INT NULL,
      notes NVARCHAR(1000) NOT NULL,
      version INT NOT NULL CONSTRAINT DF_export_forecast_tender_version DEFAULT (1),
      updated_by NVARCHAR(255) NOT NULL,
      updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_export_forecast_tender_updated DEFAULT (SYSUTCDATETIME()),
      CONSTRAINT CK_export_forecast_tender_quantity CHECK (quantity > 0),
      CONSTRAINT CK_export_forecast_tender_probability CHECK (probability IS NULL OR (probability >= 0 AND probability <= 100)),
      CONSTRAINT CK_export_forecast_tender_status CHECK (status IN (N'published', N'analysis', N'offered', N'won', N'lost', N'cancelled'))
    );

  IF OBJECT_ID(N'dbo.export_forecast_history', N'U') IS NULL
    CREATE TABLE dbo.export_forecast_history (
      id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_export_forecast_history PRIMARY KEY,
      entity_type NVARCHAR(20) NOT NULL,
      entity_id NVARCHAR(100) NOT NULL,
      payload NVARCHAR(MAX) NOT NULL,
      changed_by NVARCHAR(255) NOT NULL,
      changed_at DATETIME2(0) NOT NULL CONSTRAINT DF_export_forecast_history_changed DEFAULT (SYSUTCDATETIME())
    );

  IF OBJECT_ID(N'dbo.export_forecast_molecule', N'U') IS NULL
     OR OBJECT_ID(N'dbo.export_forecast_item', N'U') IS NULL
     OR OBJECT_ID(N'dbo.export_forecast_tender', N'U') IS NULL
     OR OBJECT_ID(N'dbo.export_forecast_history', N'U') IS NULL
    THROW 51451, N'Validation failed: forecast tables are missing.', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
