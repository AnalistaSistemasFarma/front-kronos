-- TEST rollback for 2026-12-28-export-forecast-TEST.sql.
-- Aborts when any forecast data exists.
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB_PRUEBAS'
  THROW 51452, N'Wrong database: this script only runs on the test database.', 1;

BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.export_forecast_history', N'U') IS NOT NULL
  BEGIN
    IF EXISTS (SELECT 1 FROM dbo.export_forecast_history WITH (TABLOCKX, HOLDLOCK))
       OR EXISTS (SELECT 1 FROM dbo.export_forecast_molecule WITH (TABLOCKX, HOLDLOCK))
       OR EXISTS (SELECT 1 FROM dbo.export_forecast_item WITH (TABLOCKX, HOLDLOCK))
       OR EXISTS (SELECT 1 FROM dbo.export_forecast_tender WITH (TABLOCKX, HOLDLOCK))
      THROW 51453, N'Rollback aborted: forecast data exists.', 1;
  END;

  IF OBJECT_ID(N'dbo.export_forecast_tender', N'U') IS NOT NULL DROP TABLE dbo.export_forecast_tender;
  IF OBJECT_ID(N'dbo.export_forecast_item', N'U') IS NOT NULL DROP TABLE dbo.export_forecast_item;
  IF OBJECT_ID(N'dbo.export_forecast_molecule', N'U') IS NOT NULL DROP TABLE dbo.export_forecast_molecule;
  IF OBJECT_ID(N'dbo.export_forecast_history', N'U') IS NOT NULL DROP TABLE dbo.export_forecast_history;

  IF OBJECT_ID(N'dbo.export_forecast_molecule', N'U') IS NOT NULL
     OR OBJECT_ID(N'dbo.export_forecast_item', N'U') IS NOT NULL
     OR OBJECT_ID(N'dbo.export_forecast_tender', N'U') IS NOT NULL
     OR OBJECT_ID(N'dbo.export_forecast_history', N'U') IS NOT NULL
    THROW 51454, N'Validation failed: forecast tables still exist.', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
