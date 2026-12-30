-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD.
-- Resources that an administrator opens for an agent: a site or one folder, with an optional end date and a reason.
-- agent_resource_directory lists what exists in each company; an operator fills it and the data is never committed.
-- The agent runtime has its own ceiling: it ignores a kind, a company or an access that its code does not allow.
-- Dates are UTC (datetime2). Additive and idempotent: two new tables. Needs 2026-12-23-agent-controls first.
-- ORDER: before the code. ROLLBACK: DROP TABLE dbo.agent_resource_grant; DROP TABLE dbo.agent_resource_directory;

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  IF OBJECT_ID(N'dbo.agent_control', N'U') IS NULL THROW 51001, N'agent_control is missing', 1;
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.agent_resource_directory', N'U') IS NULL
    CREATE TABLE dbo.agent_resource_directory (
      id_resource INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_resource_directory PRIMARY KEY,
      kind VARCHAR(20) NOT NULL,
      company NVARCHAR(60) NOT NULL,
      code NVARCHAR(120) NOT NULL,
      label NVARCHAR(200) NOT NULL,
      external_id NVARCHAR(200) NOT NULL,
      is_sensitive BIT NOT NULL CONSTRAINT DF_agent_resource_directory_sensitive DEFAULT (0),
      updated_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_resource_directory_updated_at DEFAULT (SYSUTCDATETIME()),
      CONSTRAINT UQ_agent_resource_directory UNIQUE (kind, company, code)
    );

  IF OBJECT_ID(N'dbo.agent_resource_grant', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.agent_resource_grant (
      id_grant INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_resource_grant PRIMARY KEY,
      id_agent INT NOT NULL CONSTRAINT FK_agent_resource_grant_agent REFERENCES dbo.agent_control (id_agent),
      id_resource INT NOT NULL CONSTRAINT FK_agent_resource_grant_resource REFERENCES dbo.agent_resource_directory (id_resource),
      folder NVARCHAR(400) NOT NULL CONSTRAINT DF_agent_resource_grant_folder DEFAULT (N''),
      access VARCHAR(5) NOT NULL,
      reason NVARCHAR(300) NOT NULL,
      ends_at DATETIME2(3) NULL,
      is_active BIT NOT NULL CONSTRAINT DF_agent_resource_grant_active DEFAULT (1),
      created_by NVARCHAR(255) NOT NULL,
      created_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_resource_grant_created_at DEFAULT (SYSUTCDATETIME()),
      ended_by NVARCHAR(255) NULL,
      ended_at DATETIME2(3) NULL,
      CONSTRAINT CK_agent_resource_grant_access CHECK (access IN ('read', 'write'))
    );
    CREATE INDEX IX_agent_resource_grant_agent ON dbo.agent_resource_grant (id_agent, is_active);
  END;

  IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_resource_directory')) <> 8
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_resource_grant')) <> 12
    THROW 51002, N'The agent resource tables do not have the expected shape', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.agent_resource_grant') AS agent_resource_grant;
