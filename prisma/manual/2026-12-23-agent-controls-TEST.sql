-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD.
-- Controls of an AI agent: on/off switch, daily cap, decision step, restrictions, history and blocked attempts.
-- The agent runtime reads them through the API. They restrict its versioned base policy and never widen it.
-- Dates are UTC (datetime2). Additive and idempotent: four new tables, no existing object changes.
-- ORDER: before the code. ROLLBACK: 2026-12-23-agent-controls-rollback.sql

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  IF OBJECT_ID(N'dbo.agent', N'U') IS NULL THROW 51001, N'agent is missing', 1;
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.agent_control', N'U') IS NULL
    CREATE TABLE dbo.agent_control (
      id_agent INT NOT NULL CONSTRAINT PK_agent_control PRIMARY KEY CONSTRAINT FK_agent_control_agent REFERENCES dbo.agent (id_agent),
      revision INT NOT NULL CONSTRAINT DF_agent_control_revision DEFAULT (1),
      is_enabled BIT NOT NULL CONSTRAINT DF_agent_control_enabled DEFAULT (1),
      turns_per_day INT NOT NULL CONSTRAINT DF_agent_control_turns DEFAULT (5000),
      decider_enabled BIT NOT NULL CONSTRAINT DF_agent_control_decider DEFAULT (1),
      updated_by NVARCHAR(255) NOT NULL,
      updated_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_control_updated_at DEFAULT (SYSUTCDATETIME()),
      -- Reported by the runtime.
      catalog_json NVARCHAR(MAX) NULL,
      usage_json NVARCHAR(2000) NULL,
      applied_revision INT NULL,
      applied_at DATETIME2(3) NULL,
      last_seen_at DATETIME2(3) NULL,
      CONSTRAINT CK_agent_control_turns CHECK (turns_per_day BETWEEN 0 AND 5000)
    );

  -- The ceiling and the default were 100 in the first version. Existing values do not change.
  IF OBJECT_DEFINITION(OBJECT_ID(N'dbo.CK_agent_control_turns')) NOT LIKE N'%5000%'
  BEGIN
    ALTER TABLE dbo.agent_control DROP CONSTRAINT CK_agent_control_turns;
    ALTER TABLE dbo.agent_control ADD CONSTRAINT CK_agent_control_turns CHECK (turns_per_day BETWEEN 0 AND 5000);
    ALTER TABLE dbo.agent_control DROP CONSTRAINT DF_agent_control_turns;
    ALTER TABLE dbo.agent_control ADD CONSTRAINT DF_agent_control_turns DEFAULT (5000) FOR turns_per_day;
  END;

  IF OBJECT_ID(N'dbo.agent_control_rule', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.agent_control_rule (
      id_rule INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_control_rule PRIMARY KEY,
      id_agent INT NOT NULL CONSTRAINT FK_agent_control_rule_control REFERENCES dbo.agent_control (id_agent),
      person NVARCHAR(255) NOT NULL,
      target_kind VARCHAR(10) NOT NULL,
      target NVARCHAR(120) NOT NULL,
      company NVARCHAR(60) NOT NULL,
      access VARCHAR(5) NOT NULL,
      effect VARCHAR(7) NOT NULL,
      reason NVARCHAR(300) NOT NULL,
      ends_at DATETIME2(3) NULL,
      is_active BIT NOT NULL CONSTRAINT DF_agent_control_rule_active DEFAULT (1),
      created_by NVARCHAR(255) NOT NULL,
      created_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_control_rule_created_at DEFAULT (SYSUTCDATETIME()),
      CONSTRAINT CK_agent_control_rule_kind CHECK (target_kind IN ('all', 'group', 'tool')),
      CONSTRAINT CK_agent_control_rule_access CHECK (access IN ('read', 'write', '*')),
      CONSTRAINT CK_agent_control_rule_effect CHECK (effect IN ('deny', 'confirm', 'allow'))
    );
    CREATE INDEX IX_agent_control_rule_agent ON dbo.agent_control_rule (id_agent, is_active);
  END;

  IF OBJECT_ID(N'dbo.agent_control_log', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.agent_control_log (
      id_log INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_control_log PRIMARY KEY,
      id_agent INT NOT NULL CONSTRAINT FK_agent_control_log_control REFERENCES dbo.agent_control (id_agent),
      revision INT NOT NULL,
      action VARCHAR(20) NOT NULL,
      before_json NVARCHAR(2000) NULL,
      after_json NVARCHAR(2000) NULL,
      changed_by NVARCHAR(255) NOT NULL,
      changed_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_control_log_changed_at DEFAULT (SYSUTCDATETIME())
    );
    CREATE INDEX IX_agent_control_log_agent ON dbo.agent_control_log (id_agent, id_log DESC);
  END;

  IF OBJECT_ID(N'dbo.agent_control_block', N'U') IS NULL
    CREATE TABLE dbo.agent_control_block (
      id_agent INT NOT NULL CONSTRAINT FK_agent_control_block_control REFERENCES dbo.agent_control (id_agent),
      day DATE NOT NULL,
      person NVARCHAR(200) NOT NULL,
      tool NVARCHAR(100) NOT NULL,
      company NVARCHAR(60) NOT NULL,
      rule_name NVARCHAR(70) NOT NULL,
      attempts INT NOT NULL,
      last_at DATETIME2(3) NOT NULL,
      CONSTRAINT PK_agent_control_block PRIMARY KEY (id_agent, day, person, tool, company, rule_name)
    );

  -- Validation: exact shape or nothing.
  IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_control')) <> 12
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_control_rule')) <> 13
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_control_log')) <> 8
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_control_block')) <> 8
    THROW 51002, N'The agent control tables do not have the expected shape', 1;
  IF OBJECT_DEFINITION(OBJECT_ID(N'dbo.CK_agent_control_turns')) NOT LIKE N'%5000%'
     OR OBJECT_DEFINITION(OBJECT_ID(N'dbo.DF_agent_control_turns')) NOT LIKE N'%5000%'
    THROW 51003, N'The daily turns do not have the expected ceiling', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.agent_control') AS agent_control, OBJECT_ID(N'dbo.agent_control_rule') AS agent_control_rule;
