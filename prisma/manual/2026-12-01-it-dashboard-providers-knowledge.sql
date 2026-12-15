/*
  Dashboard TI - lote 3 (2026-12-01). Run AFTER the earlier it-dashboard scripts.
  1. company_internet: secondary_ips (public IPs besides the main one) and the
     device that delivers the service (brand, reference, serial, own or rented).
  2. it_service_provider: service providers of each company.
  3. it_knowledge_file: «Manual y configuración» files of software and hardware.
  4. it_software_update: update history of software records.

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
IF OBJECT_ID(N'dbo.company_internet', N'U') IS NULL
BEGIN
  RAISERROR(N'Run the earlier it-dashboard scripts first. Nothing was changed.', 16, 1);
  RETURN;
END;

BEGIN TRY
  BEGIN TRAN;

  IF COL_LENGTH(N'dbo.company_internet', N'secondary_ips') IS NULL
    EXEC (N'ALTER TABLE dbo.company_internet ADD secondary_ips nvarchar(1000) NULL, device_brand nvarchar(60) NULL,
            device_reference nvarchar(100) NULL, device_serial nvarchar(100) NULL,
            device_ownership nvarchar(20) NULL CONSTRAINT CK_company_internet_ownership CHECK (device_ownership IN (N''propio'', N''arriendo''));');

  IF OBJECT_ID(N'dbo.it_service_provider', N'U') IS NULL
    EXEC (N'
      CREATE TABLE dbo.it_service_provider (
        id               int IDENTITY(1,1) NOT NULL CONSTRAINT PK_it_service_provider PRIMARY KEY,
        id_company       int            NOT NULL,
        label            nvarchar(100)  NULL,
        name             nvarchar(150)  NOT NULL,
        tax_id           nvarchar(30)   NULL,
        service          nvarchar(300)  NULL,
        contact_name     nvarchar(150)  NULL,
        phone            nvarchar(50)   NULL,
        email            nvarchar(254)  NULL,
        website          nvarchar(300)  NULL,
        contract_number  nvarchar(50)   NULL,
        monthly_cost     decimal(18,2)  NULL CONSTRAINT CK_it_service_provider_cost CHECK (monthly_cost >= 0),
        start_date       date           NULL,
        end_date         date           NULL,
        notes            nvarchar(1000) NULL,
        updated_at       datetime2(0)   NOT NULL CONSTRAINT DF_it_service_provider_updated_at DEFAULT SYSUTCDATETIME(),
        updated_by       nvarchar(320)  NULL
      );
      CREATE INDEX IX_it_service_provider_company ON dbo.it_service_provider (id_company);');

  IF OBJECT_ID(N'dbo.it_knowledge_file', N'U') IS NULL
    EXEC (N'
      CREATE TABLE dbo.it_knowledge_file (
        id           int IDENTITY(1,1) NOT NULL CONSTRAINT PK_it_knowledge_file PRIMARY KEY,
        target_type  nvarchar(20)    NOT NULL CONSTRAINT CK_it_knowledge_file_type CHECK (target_type IN (N''software'', N''asset'')),
        target_id    int             NOT NULL,
        file_name    nvarchar(160)   NOT NULL,
        mime         nvarchar(100)   NOT NULL,
        content      varbinary(max)  NOT NULL,
        note         nvarchar(200)   NULL,
        created_at   datetime2(0)    NOT NULL CONSTRAINT DF_it_knowledge_file_created_at DEFAULT SYSUTCDATETIME(),
        created_by   nvarchar(320)   NULL,
        CONSTRAINT CK_it_knowledge_file_size CHECK (DATALENGTH(content) <= 8388608)
      );
      CREATE INDEX IX_it_knowledge_file_target ON dbo.it_knowledge_file (target_type, target_id);');

  IF OBJECT_ID(N'dbo.it_software_update', N'U') IS NULL
    EXEC (N'
      CREATE TABLE dbo.it_software_update (
        id           int IDENTITY(1,1) NOT NULL CONSTRAINT PK_it_software_update PRIMARY KEY,
        id_software  int            NOT NULL,
        update_date  date           NOT NULL,
        version      nvarchar(100)  NULL,
        description  nvarchar(500)  NULL,
        created_at   datetime2(0)   NOT NULL CONSTRAINT DF_it_software_update_created_at DEFAULT SYSUTCDATETIME(),
        created_by   nvarchar(320)  NULL
      );
      CREATE INDEX IX_it_software_update_software ON dbo.it_software_update (id_software, update_date DESC);');

  IF COL_LENGTH(N'dbo.company_internet', N'device_ownership') IS NULL OR OBJECT_ID(N'dbo.it_service_provider', N'U') IS NULL
     OR OBJECT_ID(N'dbo.it_knowledge_file', N'U') IS NULL OR OBJECT_ID(N'dbo.it_software_update', N'U') IS NULL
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

SELECT DB_NAME() AS db, COL_LENGTH(N'dbo.company_internet', N'secondary_ips') AS secondary_ips,
  OBJECT_ID(N'dbo.it_service_provider') AS providers, OBJECT_ID(N'dbo.it_knowledge_file') AS knowledge,
  OBJECT_ID(N'dbo.it_software_update') AS updates;

/* ---------------------------------------------------------------------------
   ROLLBACK

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  BEGIN TRAN;
  DROP TABLE IF EXISTS dbo.it_software_update;
  DROP TABLE IF EXISTS dbo.it_knowledge_file;
  DROP TABLE IF EXISTS dbo.it_service_provider;
  ALTER TABLE dbo.company_internet DROP CONSTRAINT CK_company_internet_ownership;
  ALTER TABLE dbo.company_internet DROP COLUMN secondary_ips, device_brand, device_reference, device_serial, device_ownership;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
--------------------------------------------------------------------------- */
