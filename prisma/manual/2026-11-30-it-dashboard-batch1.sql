/*
  Dashboard TI - batch of 2026-11-30. Run AFTER the earlier it-dashboard scripts.
  1. it_software: category (licenciado / open_source / free), provider_url,
     version, last_update_date, id_department (area), notice_stage (30/15/5 day
     notices); license_type also accepts «pago_por_uso».
  2. asset_server_network: ilo (iLO / iDRAC address of the server).
  3. Menu entry of /process/help-desk/it-dashboard renamed to «DASHBOARD ACTIVOS TI».

  - Checks the database before any change (@expected_db).
  - Idempotent.
  - One transaction: COMMIT only if the validation passes, otherwise
    ROLLBACK + THROW. Never leaves a transaction open.

  PRUEBAS: already applied in KRONOSDB_PRUEBAS on 2026-11-30.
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
IF OBJECT_ID(N'dbo.it_software', N'U') IS NULL OR OBJECT_ID(N'dbo.asset_server_network', N'U') IS NULL
BEGIN
  RAISERROR(N'Run the earlier it-dashboard scripts first. Nothing was changed.', 16, 1);
  RETURN;
END;

BEGIN TRY
  BEGIN TRAN;

  IF COL_LENGTH(N'dbo.it_software', N'category') IS NULL
    EXEC (N'ALTER TABLE dbo.it_software ADD category nvarchar(20) NULL CONSTRAINT CK_it_software_category CHECK (category IN (N''licenciado'', N''open_source'', N''free''));');
  IF COL_LENGTH(N'dbo.it_software', N'provider_url') IS NULL
    EXEC (N'ALTER TABLE dbo.it_software ADD provider_url nvarchar(300) NULL;');
  IF COL_LENGTH(N'dbo.it_software', N'version') IS NULL
    EXEC (N'ALTER TABLE dbo.it_software ADD version nvarchar(100) NULL;');
  IF COL_LENGTH(N'dbo.it_software', N'last_update_date') IS NULL
    EXEC (N'ALTER TABLE dbo.it_software ADD last_update_date date NULL;');
  IF COL_LENGTH(N'dbo.it_software', N'id_department') IS NULL
    EXEC (N'ALTER TABLE dbo.it_software ADD id_department int NULL;');
  IF COL_LENGTH(N'dbo.it_software', N'notice_stage') IS NULL
    EXEC (N'ALTER TABLE dbo.it_software ADD notice_stage tinyint NULL;');

  IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_it_software_license_type' AND definition NOT LIKE N'%pago_por_uso%')
    EXEC (N'ALTER TABLE dbo.it_software DROP CONSTRAINT CK_it_software_license_type;');
  IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_it_software_license_type')
    EXEC (N'ALTER TABLE dbo.it_software ADD CONSTRAINT CK_it_software_license_type CHECK (license_type IN (N''perpetua'', N''mensual'', N''semestral'', N''anual'', N''pago_por_uso''));');

  IF COL_LENGTH(N'dbo.asset_server_network', N'ilo') IS NULL
    EXEC (N'ALTER TABLE dbo.asset_server_network ADD ilo nvarchar(200) NULL;');

  UPDATE dbo.subprocess SET subprocess = N'DASHBOARD ACTIVOS TI'
  WHERE subprocess_url = N'/process/help-desk/it-dashboard' AND subprocess <> N'DASHBOARD ACTIVOS TI';

  IF COL_LENGTH(N'dbo.it_software', N'category') IS NULL
     OR COL_LENGTH(N'dbo.it_software', N'notice_stage') IS NULL
     OR COL_LENGTH(N'dbo.asset_server_network', N'ilo') IS NULL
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

SELECT DB_NAME() AS db,
  COL_LENGTH(N'dbo.it_software', N'category') AS category,
  COL_LENGTH(N'dbo.asset_server_network', N'ilo') AS ilo,
  (SELECT subprocess FROM dbo.subprocess WHERE subprocess_url = N'/process/help-desk/it-dashboard') AS menu_name;

/* ---------------------------------------------------------------------------
   ROLLBACK

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  BEGIN TRAN;
  UPDATE dbo.subprocess SET subprocess = N'Dashboard TI' WHERE subprocess_url = N'/process/help-desk/it-dashboard';
  ALTER TABLE dbo.asset_server_network DROP COLUMN ilo;
  ALTER TABLE dbo.it_software DROP CONSTRAINT CK_it_software_category;
  ALTER TABLE dbo.it_software DROP COLUMN category, provider_url, version, last_update_date, id_department, notice_stage;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
--------------------------------------------------------------------------- */
