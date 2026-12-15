/*
  Dashboard TI - table asset_attachment: files attached to any asset
  (invoices, maintenance reports, photos...). 2026-11-30.

  - Checks the database before any change (@expected_db).
  - Idempotent: creates the table only if it does not exist.
  - One transaction: COMMIT only if the table exists afterwards, otherwise
    ROLLBACK + THROW. Never leaves a transaction open.
  - Max 8 MB per file (also checked by the API).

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

BEGIN TRY
  BEGIN TRAN;

  IF OBJECT_ID(N'dbo.asset_attachment', N'U') IS NULL
    EXEC (N'
      CREATE TABLE dbo.asset_attachment (
        id          int IDENTITY(1,1) NOT NULL CONSTRAINT PK_asset_attachment PRIMARY KEY,
        id_asset    int             NOT NULL,
        file_name   nvarchar(160)   NOT NULL,
        mime        nvarchar(100)   NOT NULL,
        content     varbinary(max)  NOT NULL,
        note        nvarchar(200)   NULL,
        created_at  datetime2(0)    NOT NULL CONSTRAINT DF_asset_attachment_created_at DEFAULT SYSUTCDATETIME(),
        created_by  nvarchar(320)   NULL,
        CONSTRAINT CK_asset_attachment_size CHECK (DATALENGTH(content) <= 8388608)
      );
      CREATE INDEX IX_asset_attachment_asset ON dbo.asset_attachment (id_asset);');

  IF OBJECT_ID(N'dbo.asset_attachment', N'U') IS NULL
  BEGIN
    ROLLBACK TRAN;
    THROW 50001, N'Validation failed: table asset_attachment was not created. Rolled back.', 1;
  END;

  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.asset_attachment', N'U') AS asset_attachment;

/* ---------------------------------------------------------------------------
   ROLLBACK - drops the table (loses the attached files).

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  BEGIN TRAN;
  DROP TABLE IF EXISTS dbo.asset_attachment;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
--------------------------------------------------------------------------- */
