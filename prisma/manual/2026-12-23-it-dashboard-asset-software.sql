/*
  Dashboard TI - Hardware: software of each server or computer (2026-12-23).
  Creates it_asset_software, in two sections: «baseline» (shown as «Software Asociado») and
  «specialized» (shown as «Software Especializado»).

  - Checks the database before any change (@expected_db).
  - Idempotent.
  - One transaction: COMMIT only if the validation passes, otherwise
    ROLLBACK + THROW. Never leaves a transaction open.

  PRUEBAS: applied in KRONOSDB_PRUEBAS on 2026-12-23.
  PRODUCTION: change @expected_db to N'KRONOSDB'; run by the authorized
  operator (Nicolas Rivera or Cristian Baldion) BEFORE the code. Rollback at the end.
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

BEGIN TRY
  BEGIN TRAN;

  IF OBJECT_ID(N'dbo.it_asset_software', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.it_asset_software (
      id          int IDENTITY(1,1) NOT NULL CONSTRAINT PK_it_asset_software PRIMARY KEY,
      id_asset    int            NOT NULL,
      section     nvarchar(20)   NOT NULL CONSTRAINT CK_it_asset_software_section CHECK (section IN (N'baseline', N'specialized')),
      name        nvarchar(300)  NOT NULL,
      provider    nvarchar(100)  NULL,
      version     nvarchar(100)  NULL,
      category    nvarchar(20)   NULL,
      notes       nvarchar(500)  NULL,
      created_at  datetime2(0)   NOT NULL CONSTRAINT DF_it_asset_software_created_at DEFAULT SYSUTCDATETIME(),
      created_by  nvarchar(320)  NULL,
      updated_at  datetime2(0)   NULL,
      updated_by  nvarchar(320)  NULL
    );
    CREATE INDEX IX_it_asset_software_asset ON dbo.it_asset_software (id_asset, section);
  END;

  IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.it_asset_software')) <> 12
    THROW 50001, N'Validation failed. Nothing was changed.', 1;

  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.it_asset_software') AS asset_software_table;

/* ROLLBACK (only after going back to the previous code; deletes the records of the window)
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  BEGIN TRAN;
  DROP TABLE dbo.it_asset_software;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
*/
