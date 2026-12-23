/*
  Dashboard TI - tables it_in_house_app and it_in_house_app_server: applications
  developed by the group, with their repository, languages, servers and ports
  (Software window, 2026-12-23).

  Do NOT write server addresses here: this repository is public.

  - Checks the database before any change (@expected_db).
  - Idempotent: creates each table only if it does not exist.
  - One transaction: COMMIT only if the validation passes, otherwise
    ROLLBACK + THROW. Never leaves a transaction open.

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

  IF OBJECT_ID(N'dbo.it_in_house_app', N'U') IS NULL
    CREATE TABLE dbo.it_in_house_app (
      id           int IDENTITY(1,1) NOT NULL CONSTRAINT PK_it_in_house_app PRIMARY KEY,
      id_company   int            NULL,   -- NULL = the whole group
      name         nvarchar(120)  NOT NULL,
      description  nvarchar(500)  NULL,
      icon         nvarchar(20)   NOT NULL CONSTRAINT DF_it_in_house_app_icon DEFAULT N'app',
      logo         nvarchar(max)  NULL,   -- data:image/...;base64
      url          nvarchar(300)  NULL,
      repository   nvarchar(140)  NULL,   -- owner/name in GitHub
      branches     nvarchar(200)  NULL,
      languages    nvarchar(300)  NULL,
      dependencies nvarchar(1000) NULL,
      created_at   datetime2(0)   NOT NULL CONSTRAINT DF_it_in_house_app_created_at DEFAULT SYSUTCDATETIME(),
      created_by   nvarchar(320)  NULL,
      updated_at   datetime2(0)   NULL,
      updated_by   nvarchar(320)  NULL
    );

  IF OBJECT_ID(N'dbo.it_in_house_app_server', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.it_in_house_app_server (
      id           int IDENTITY(1,1) NOT NULL CONSTRAINT PK_it_in_house_app_server PRIMARY KEY,
      id_app       int            NOT NULL CONSTRAINT FK_it_in_house_app_server_app
                                  REFERENCES dbo.it_in_house_app (id) ON DELETE CASCADE,
      environment  nvarchar(20)   NOT NULL CONSTRAINT CK_it_in_house_app_server_env
                                  CHECK (environment IN (N'production', N'testing')),
      server_name  nvarchar(120)  NOT NULL,
      host         nvarchar(253)  NOT NULL,
      ports        nvarchar(1000) NULL    -- 8445 Web, 3003 Proxy
    );
    CREATE INDEX IX_it_in_house_app_server_app ON dbo.it_in_house_app_server (id_app);
  END;

  IF OBJECT_ID(N'dbo.it_in_house_app', N'U') IS NULL OR OBJECT_ID(N'dbo.it_in_house_app_server', N'U') IS NULL
    THROW 50001, N'Validation failed. Nothing was changed.', 1;

  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.it_in_house_app', N'U') AS it_in_house_app,
       OBJECT_ID(N'dbo.it_in_house_app_server', N'U') AS it_in_house_app_server;

/* ROLLBACK (loses the registered applications)
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  BEGIN TRAN;
  DROP TABLE IF EXISTS dbo.it_in_house_app_server;
  DROP TABLE IF EXISTS dbo.it_in_house_app;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
*/
