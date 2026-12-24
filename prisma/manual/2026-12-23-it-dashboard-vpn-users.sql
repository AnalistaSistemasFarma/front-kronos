/*
  Dashboard TI - Software: VPN users (2026-12-23).
  Creates it_vpn_user: user name, company and whether it is enabled. No passwords.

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

  IF OBJECT_ID(N'dbo.it_vpn_user', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.it_vpn_user (
      id          int IDENTITY(1,1) NOT NULL CONSTRAINT PK_it_vpn_user PRIMARY KEY,
      username    nvarchar(200)  NOT NULL,
      id_company  int            NOT NULL,
      enabled     bit            NOT NULL CONSTRAINT DF_it_vpn_user_enabled DEFAULT 1,
      created_at  datetime2(0)   NOT NULL CONSTRAINT DF_it_vpn_user_created_at DEFAULT SYSUTCDATETIME(),
      created_by  nvarchar(320)  NULL,
      updated_at  datetime2(0)   NULL,
      updated_by  nvarchar(320)  NULL
    );
    CREATE UNIQUE INDEX UX_it_vpn_user_company_username ON dbo.it_vpn_user (id_company, username);
  END;

  IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.it_vpn_user')) <> 8
    THROW 50001, N'Validation failed. Nothing was changed.', 1;

  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.it_vpn_user') AS vpn_user_table;

/* ROLLBACK (only after going back to the previous code; deletes the registered users)
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  BEGIN TRAN;
  DROP TABLE dbo.it_vpn_user;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
*/
