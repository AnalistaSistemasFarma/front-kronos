/*
  Requester-scoped reads of the kronos MCP (2026-12-16, mcp/src/requesterScope.ts). KRONOSDB_PRUEBAS only.
  Creates three EMPTY configuration tables; nothing changes until a row is added:
    - dbo.agent_read_scope: read scope per agent code (company | requester | system), optional role name,
      include_help_desk (0 = the agent never reads help-desk cases on behalf of a person).
    - dbo.agent_read_scope_process: role allowlist of process categories (or whole request categories).
      No rows for an agent = no role configured: sensitive processes are excluded (fail closed).
    - dbo.sensitive_process_category: explicit list of sensitive processes/categories.
  The MCP reads them every 60 s (no restart). Missing tables = nothing configured.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
  Run it with a personal account, never with an application login.
  Rollback: 2026-12-16-agent-read-scope-rollback.sql
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53171, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.agent_read_scope', N'U') IS NULL
  CREATE TABLE dbo.agent_read_scope (
    agent_code NVARCHAR(60) NOT NULL CONSTRAINT PK_agent_read_scope PRIMARY KEY,
    mode NVARCHAR(20) NOT NULL CONSTRAINT CK_agent_read_scope_mode CHECK (mode IN (N'company', N'requester', N'system')),
    role_name NVARCHAR(120) NULL,
    include_help_desk BIT NOT NULL CONSTRAINT DF_agent_read_scope_help_desk DEFAULT (1),
    notes NVARCHAR(500) NULL,
    updated_by NVARCHAR(255) NULL,
    updated_at DATETIME2 NOT NULL CONSTRAINT DF_agent_read_scope_updated DEFAULT (SYSUTCDATETIME())
  );

IF OBJECT_ID(N'dbo.agent_read_scope_process', N'U') IS NULL
  CREATE TABLE dbo.agent_read_scope_process (
    id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_read_scope_process PRIMARY KEY,
    agent_code NVARCHAR(60) NOT NULL,
    id_process_category INT NULL,
    id_category_request INT NULL,
    created_by NVARCHAR(255) NULL,
    created_at DATETIME2 NOT NULL CONSTRAINT DF_agent_read_scope_process_created DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT CK_agent_read_scope_process_target CHECK (
      (id_process_category IS NOT NULL AND id_category_request IS NULL) OR (id_process_category IS NULL AND id_category_request IS NOT NULL))
  );

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_agent_read_scope_process_agent' AND object_id = OBJECT_ID(N'dbo.agent_read_scope_process'))
  CREATE INDEX IX_agent_read_scope_process_agent ON dbo.agent_read_scope_process (agent_code);

IF OBJECT_ID(N'dbo.sensitive_process_category', N'U') IS NULL
  CREATE TABLE dbo.sensitive_process_category (
    id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_sensitive_process_category PRIMARY KEY,
    id_process_category INT NULL,
    id_category_request INT NULL,
    reason NVARCHAR(200) NULL,
    created_by NVARCHAR(255) NULL,
    created_at DATETIME2 NOT NULL CONSTRAINT DF_sensitive_process_category_created DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT CK_sensitive_process_category_target CHECK (
      (id_process_category IS NOT NULL AND id_category_request IS NULL) OR (id_process_category IS NULL AND id_category_request IS NOT NULL))
  );

DECLARE @ok INT =
  CASE WHEN OBJECT_ID(N'dbo.agent_read_scope', N'U') IS NOT NULL THEN 1 ELSE 0 END
  + CASE WHEN OBJECT_ID(N'dbo.agent_read_scope_process', N'U') IS NOT NULL THEN 1 ELSE 0 END
  + CASE WHEN OBJECT_ID(N'dbo.sensitive_process_category', N'U') IS NOT NULL THEN 1 ELSE 0 END;
IF @ok <> 3
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53172, N'Validation failed: the three read scope tables were not created.', 1;
END

COMMIT TRANSACTION;

SELECT @ok AS read_scope_tables, (SELECT COUNT(*) FROM dbo.agent_read_scope) AS configured_agents, @@TRANCOUNT AS open_transactions;
