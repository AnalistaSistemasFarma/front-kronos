-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD.
-- Who may read or write the shared memory of agents: spaces with members, and loans of chosen topics with an end date.
-- The notes are not here: they stay with the agent runtime. Without a row an agent is isolated, which is the default.
-- Dates are UTC (datetime2). Additive and idempotent: four new tables. Needs 2026-12-23-agent-controls first.
-- ORDER: before the code. ROLLBACK: 2026-12-23-agent-memory-rollback.sql

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  IF OBJECT_ID(N'dbo.agent_control', N'U') IS NULL THROW 51001, N'agent_control is missing', 1;
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.agent_memory_space', N'U') IS NULL
    CREATE TABLE dbo.agent_memory_space (
      id_space INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_memory_space PRIMARY KEY,
      code VARCHAR(60) NOT NULL CONSTRAINT UQ_agent_memory_space_code UNIQUE,
      name NVARCHAR(120) NOT NULL,
      kind VARCHAR(10) NOT NULL,
      created_by NVARCHAR(255) NOT NULL,
      created_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_memory_space_created_at DEFAULT (SYSUTCDATETIME()),
      CONSTRAINT CK_agent_memory_space_kind CHECK (kind IN ('team', 'company', 'project'))
    );

  IF OBJECT_ID(N'dbo.agent_memory_member', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.agent_memory_member (
      id_member INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_memory_member PRIMARY KEY,
      id_space INT NOT NULL CONSTRAINT FK_agent_memory_member_space REFERENCES dbo.agent_memory_space (id_space),
      id_agent INT NOT NULL CONSTRAINT FK_agent_memory_member_agent REFERENCES dbo.agent_control (id_agent),
      access VARCHAR(5) NOT NULL,
      is_active BIT NOT NULL CONSTRAINT DF_agent_memory_member_active DEFAULT (1),
      created_by NVARCHAR(255) NOT NULL,
      created_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_memory_member_created_at DEFAULT (SYSUTCDATETIME()),
      ended_by NVARCHAR(255) NULL,
      ended_at DATETIME2(3) NULL,
      CONSTRAINT CK_agent_memory_member_access CHECK (access IN ('read', 'write'))
    );
    CREATE UNIQUE INDEX UX_agent_memory_member_active ON dbo.agent_memory_member (id_space, id_agent) WHERE is_active = 1;
  END;

  IF OBJECT_ID(N'dbo.agent_memory_loan', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.agent_memory_loan (
      id_loan INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_memory_loan PRIMARY KEY,
      id_owner INT NOT NULL CONSTRAINT FK_agent_memory_loan_owner REFERENCES dbo.agent_control (id_agent),
      id_borrower INT NOT NULL CONSTRAINT FK_agent_memory_loan_borrower REFERENCES dbo.agent_control (id_agent),
      topics_json NVARCHAR(2000) NOT NULL,
      access VARCHAR(5) NOT NULL,
      reason NVARCHAR(300) NOT NULL,
      ends_at DATETIME2(3) NOT NULL,
      is_active BIT NOT NULL CONSTRAINT DF_agent_memory_loan_active DEFAULT (1),
      created_by NVARCHAR(255) NOT NULL,
      created_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_memory_loan_created_at DEFAULT (SYSUTCDATETIME()),
      ended_by NVARCHAR(255) NULL,
      ended_at DATETIME2(3) NULL,
      CONSTRAINT CK_agent_memory_loan_access CHECK (access IN ('read', 'write')),
      CONSTRAINT CK_agent_memory_loan_agents CHECK (id_owner <> id_borrower),
      CONSTRAINT CK_agent_memory_loan_topics CHECK (ISJSON(topics_json) = 1)
    );
    CREATE INDEX IX_agent_memory_loan_borrower ON dbo.agent_memory_loan (id_borrower, is_active);
  END;

  IF OBJECT_ID(N'dbo.agent_memory_read', N'U') IS NULL
    CREATE TABLE dbo.agent_memory_read (
      id_agent INT NOT NULL CONSTRAINT FK_agent_memory_read_agent REFERENCES dbo.agent_control (id_agent),
      day DATE NOT NULL,
      place NVARCHAR(120) NOT NULL,
      reads INT NOT NULL,
      CONSTRAINT PK_agent_memory_read PRIMARY KEY (id_agent, day, place)
    );

  -- Validation: exact shape or nothing.
  IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_memory_space')) <> 6
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_memory_member')) <> 9
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_memory_loan')) <> 12
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_memory_read')) <> 4
    THROW 51002, N'The agent memory tables do not have the expected shape', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.agent_memory_loan') AS agent_memory_loan;
