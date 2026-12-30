-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD.
-- Directed links between agents: who may ask whom, about which areas and companies, only questions or also approved
-- actions, with a daily limit and an end date. Without a row no agent can ask another one, which is the default.
-- `secret` signs the requests of one link. Only the two agents of the link receive it; no screen shows it.
-- Dates are UTC (datetime2). Additive and idempotent: two new tables. Needs 2026-12-23-agent-controls first.
-- ORDER: before the code. ROLLBACK: DROP TABLE dbo.agent_link_call; DROP TABLE dbo.agent_link;

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  IF OBJECT_ID(N'dbo.agent_control', N'U') IS NULL THROW 51001, N'agent_control is missing', 1;
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.agent_link', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.agent_link (
      id_link INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_link PRIMARY KEY,
      id_from INT NOT NULL CONSTRAINT FK_agent_link_from REFERENCES dbo.agent_control (id_agent),
      id_to INT NOT NULL CONSTRAINT FK_agent_link_to REFERENCES dbo.agent_control (id_agent),
      areas_json NVARCHAR(1000) NOT NULL,
      companies_json NVARCHAR(1000) NOT NULL,
      mode VARCHAR(6) NOT NULL,
      max_per_day INT NOT NULL,
      max_steps INT NOT NULL,
      reason NVARCHAR(300) NOT NULL,
      secret CHAR(64) NOT NULL,
      ends_at DATETIME2(3) NOT NULL,
      is_active BIT NOT NULL CONSTRAINT DF_agent_link_active DEFAULT (1),
      created_by NVARCHAR(255) NOT NULL,
      created_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_link_created_at DEFAULT (SYSUTCDATETIME()),
      ended_by NVARCHAR(255) NULL,
      ended_at DATETIME2(3) NULL,
      CONSTRAINT CK_agent_link_agents CHECK (id_from <> id_to),
      CONSTRAINT CK_agent_link_mode CHECK (mode IN ('query', 'action')),
      CONSTRAINT CK_agent_link_limits CHECK (max_per_day BETWEEN 1 AND 1000 AND max_steps BETWEEN 1 AND 40),
      CONSTRAINT CK_agent_link_json CHECK (ISJSON(areas_json) = 1 AND ISJSON(companies_json) = 1)
    );
    CREATE INDEX IX_agent_link_to ON dbo.agent_link (id_to, is_active);
  END;

  IF OBJECT_ID(N'dbo.agent_link_call', N'U') IS NULL
    CREATE TABLE dbo.agent_link_call (
      id_link INT NOT NULL CONSTRAINT FK_agent_link_call_link REFERENCES dbo.agent_link (id_link),
      id_agent INT NOT NULL,
      day DATE NOT NULL,
      answered INT NOT NULL,
      refused INT NOT NULL,
      CONSTRAINT PK_agent_link_call PRIMARY KEY (id_link, id_agent, day)
    );

  IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_link')) <> 16
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_link_call')) <> 5
    THROW 51002, N'The agent link tables do not have the expected shape', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.agent_link') AS agent_link;
