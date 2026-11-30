/*
  Dashboard TI - table it_change_request_link: software records and server /
  Fortinet assets linked to SynerLink change control requests
  (requests_general of a «Control de cambios» workflow). 2026-11-29.

  - Checks the database before any change (@expected_db).
  - Idempotent: creates the table only if it does not exist.
  - One transaction: COMMIT only if the table exists afterwards, otherwise
    ROLLBACK + THROW. Never leaves a transaction open.
  - Only links are stored; the requests themselves are never modified.

  PRUEBAS: already applied in KRONOSDB_PRUEBAS on 2026-11-29.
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

  IF OBJECT_ID(N'dbo.it_change_request_link', N'U') IS NULL
    EXEC (N'
      CREATE TABLE dbo.it_change_request_link (
        id                  int IDENTITY(1,1) NOT NULL CONSTRAINT PK_it_change_request_link PRIMARY KEY,
        target_type         nvarchar(20)   NOT NULL CONSTRAINT CK_it_change_request_link_type CHECK (target_type IN (N''software'', N''asset'')),
        target_id           int            NOT NULL,
        id_request_general  int            NOT NULL,
        note                nvarchar(300)  NULL,
        created_at          datetime2(0)   NOT NULL CONSTRAINT DF_it_change_request_link_created_at DEFAULT SYSUTCDATETIME(),
        created_by          nvarchar(320)  NULL,
        CONSTRAINT UQ_it_change_request_link UNIQUE (target_type, target_id, id_request_general)
      );
      CREATE INDEX IX_it_change_request_link_request ON dbo.it_change_request_link (id_request_general);');

  IF OBJECT_ID(N'dbo.it_change_request_link', N'U') IS NULL
  BEGIN
    ROLLBACK TRAN;
    THROW 50001, N'Validation failed: table it_change_request_link was not created. Rolled back.', 1;
  END;

  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.it_change_request_link', N'U') AS it_change_request_link;

/* ---------------------------------------------------------------------------
   ROLLBACK - drops the table (loses the links, not the requests).

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  BEGIN TRAN;
  DROP TABLE IF EXISTS dbo.it_change_request_link;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
--------------------------------------------------------------------------- */
