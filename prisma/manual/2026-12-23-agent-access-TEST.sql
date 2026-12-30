-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD.
-- Permissions for every agent: profile, rules at five levels, proposals and history.
-- No agent obeys these tables until its own control is installed; until then the screen is informative.
-- The first rules are generic: a base for every agent and one starting point for each role template.
-- Dates are UTC (datetime2). Additive and idempotent: four new tables. ORDER: before the code.
-- ROLLBACK: DROP TABLE dbo.agent_access_proposal, dbo.agent_access_rule, dbo.agent_access_profile, dbo.agent_access_log;

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  IF OBJECT_ID(N'dbo.agent', N'U') IS NULL THROW 51001, N'agent is missing', 1;
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.agent_access_profile', N'U') IS NULL
    CREATE TABLE dbo.agent_access_profile (
      id_agent INT NOT NULL CONSTRAINT PK_agent_access_profile PRIMARY KEY CONSTRAINT FK_agent_access_profile_agent REFERENCES dbo.agent (id_agent),
      template_code VARCHAR(40) NULL,
      area NVARCHAR(60) NULL,
      runtime VARCHAR(12) NOT NULL CONSTRAINT DF_agent_access_profile_runtime DEFAULT ('unknown'),
      mode VARCHAR(8) NOT NULL CONSTRAINT DF_agent_access_profile_mode DEFAULT ('observe'),
      is_enabled BIT NOT NULL CONSTRAINT DF_agent_access_profile_enabled DEFAULT (1),
      last_seen_at DATETIME2(3) NULL,
      updated_by NVARCHAR(255) NOT NULL,
      updated_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_access_profile_updated_at DEFAULT (SYSUTCDATETIME()),
      CONSTRAINT CK_agent_access_profile_runtime CHECK (runtime IN ('strands', 'claude-code', 'openclaw', 'unknown')),
      CONSTRAINT CK_agent_access_profile_mode CHECK (mode IN ('observe', 'enforce'))
    );

  IF OBJECT_ID(N'dbo.agent_access_log', N'U') IS NULL
    CREATE TABLE dbo.agent_access_log (
      id_log INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_access_log PRIMARY KEY,
      action VARCHAR(20) NOT NULL,
      before_json NVARCHAR(2000) NULL,
      after_json NVARCHAR(2000) NULL,
      changed_by NVARCHAR(255) NOT NULL,
      changed_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_access_log_changed_at DEFAULT (SYSUTCDATETIME())
    );

  IF OBJECT_ID(N'dbo.agent_access_proposal', N'U') IS NULL
    CREATE TABLE dbo.agent_access_proposal (
      id_proposal INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_access_proposal PRIMARY KEY,
      id_agent INT NOT NULL CONSTRAINT FK_agent_access_proposal_agent REFERENCES dbo.agent (id_agent),
      function_code VARCHAR(60) NOT NULL,
      company VARCHAR(20) NOT NULL,
      detail NVARCHAR(1000) NOT NULL,
      source NVARCHAR(120) NOT NULL,
      status VARCHAR(10) NOT NULL CONSTRAINT DF_agent_access_proposal_status DEFAULT ('proposed'),
      decided_by NVARCHAR(255) NULL,
      decided_at DATETIME2(3) NULL,
      CONSTRAINT UQ_agent_access_proposal UNIQUE (id_agent, function_code, company),
      CONSTRAINT CK_agent_access_proposal_status CHECK (status IN ('proposed', 'accepted', 'rejected'))
    );

  IF OBJECT_ID(N'dbo.agent_access_rule', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.agent_access_rule (
      id_rule INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_access_rule PRIMARY KEY,
      scope VARCHAR(8) NOT NULL,
      scope_key NVARCHAR(60) NOT NULL,
      person NVARCHAR(255) NULL,
      target_kind VARCHAR(8) NOT NULL,
      target VARCHAR(60) NOT NULL,
      company VARCHAR(20) NOT NULL,
      effect VARCHAR(7) NOT NULL,
      reason NVARCHAR(300) NOT NULL,
      ends_at DATETIME2(3) NULL,
      is_active BIT NOT NULL CONSTRAINT DF_agent_access_rule_active DEFAULT (1),
      created_by NVARCHAR(255) NOT NULL,
      created_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_access_rule_created_at DEFAULT (SYSUTCDATETIME()),
      ended_by NVARCHAR(255) NULL,
      ended_at DATETIME2(3) NULL,
      CONSTRAINT CK_agent_access_rule_scope CHECK (scope IN ('global', 'company', 'template', 'agent', 'person')),
      CONSTRAINT CK_agent_access_rule_person CHECK ((scope = 'person' AND person IS NOT NULL) OR (scope <> 'person' AND person IS NULL)),
      CONSTRAINT CK_agent_access_rule_kind CHECK (target_kind IN ('all', 'area', 'function')),
      CONSTRAINT CK_agent_access_rule_effect CHECK (effect IN ('deny', 'confirm', 'allow')),
      CONSTRAINT CK_agent_access_rule_all CHECK (target_kind <> 'all' OR effect = 'deny')
    );
    CREATE INDEX IX_agent_access_rule_active ON dbo.agent_access_rule (is_active, scope, scope_key);

    DECLARE @seed TABLE (scope VARCHAR(8), scope_key NVARCHAR(60), target VARCHAR(60), effect VARCHAR(7), reason NVARCHAR(300));
    INSERT INTO @seed VALUES
      ('global', N'*', 'documents.read', 'allow', N'Base de todos los agentes.'),
      ('global', N'*', 'documents.create', 'allow', N'Base de todos los agentes.'),
      ('global', N'*', 'memory.own', 'allow', N'Base de todos los agentes.'),
      ('global', N'*', 'tasks.schedule', 'allow', N'Base de todos los agentes.'),
      ('global', N'*', 'web.search', 'allow', N'Base de todos los agentes.'),
      ('global', N'*', 'web.read', 'allow', N'Base de todos los agentes.'),
      ('global', N'*', 'projects.read', 'allow', N'Base de todos los agentes.'),
      ('global', N'*', 'projects.propose', 'allow', N'Base de todos los agentes.'),
      ('global', N'*', 'mail.send', 'confirm', N'Sale de la conversación o cambia datos: una persona aprueba.'),
      ('global', N'*', 'teams.send', 'confirm', N'Sale de la conversación o cambia datos: una persona aprueba.'),
      ('global', N'*', 'sap.write', 'confirm', N'Sale de la conversación o cambia datos: una persona aprueba.'),
      ('global', N'*', 'sapsend.write', 'confirm', N'Sale de la conversación o cambia datos: una persona aprueba.'),
      ('global', N'*', 'integrations.website', 'confirm', N'Sale de la conversación o cambia datos: una persona aprueba.'),
      ('global', N'*', 'calendar.write', 'confirm', N'Sale de la conversación o cambia datos: una persona aprueba.'),
      ('template', N'purchasing', 'mail.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'purchasing', 'calendar.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'purchasing', 'meetings.transcripts', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'purchasing', 'teams.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'purchasing', 'sharepoint.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'purchasing', 'onedrive.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'purchasing', 'synerlink.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'purchasing', 'sap.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'purchasing', 'sapsend.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'purchasing', 'synerlink.write', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'sales', 'mail.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'sales', 'calendar.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'sales', 'meetings.transcripts', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'sales', 'teams.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'sales', 'sharepoint.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'sales', 'onedrive.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'sales', 'synerlink.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'sales', 'sap.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'sales', 'integrations.crm', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'treasury', 'mail.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'treasury', 'calendar.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'treasury', 'meetings.transcripts', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'treasury', 'teams.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'treasury', 'sharepoint.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'treasury', 'onedrive.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'treasury', 'synerlink.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'treasury', 'sap.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'treasury', 'sapsend.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'quality', 'mail.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'quality', 'calendar.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'quality', 'meetings.transcripts', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'quality', 'teams.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'quality', 'sharepoint.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'quality', 'onedrive.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'quality', 'synerlink.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'quality', 'synerlink.documents', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'quality', 'sap.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'human-resources', 'mail.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'human-resources', 'calendar.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'human-resources', 'meetings.transcripts', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'human-resources', 'teams.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'human-resources', 'sharepoint.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'human-resources', 'onedrive.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'human-resources', 'synerlink.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'human-resources', 'attendance.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'mail.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'calendar.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'meetings.transcripts', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'teams.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'sharepoint.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'onedrive.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'synerlink.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'sap.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'sapsend.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'synerlink.write', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'synerlink.documents', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'code.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'code.write', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'code.monitoring', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'memory.notes', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'it', 'system.sandbox', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'regulatory', 'mail.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'regulatory', 'calendar.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'regulatory', 'meetings.transcripts', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'regulatory', 'teams.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'regulatory', 'sharepoint.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'regulatory', 'onedrive.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'regulatory', 'synerlink.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'regulatory', 'sharepoint.write', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'regulatory', 'synerlink.documents', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'logistics', 'mail.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'logistics', 'calendar.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'logistics', 'meetings.transcripts', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'logistics', 'teams.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'logistics', 'sharepoint.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'logistics', 'onedrive.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'logistics', 'synerlink.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'logistics', 'sap.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'executive', 'mail.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'executive', 'calendar.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'executive', 'meetings.transcripts', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'executive', 'teams.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'executive', 'sharepoint.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'executive', 'onedrive.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'executive', 'synerlink.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'executive', 'sap.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'executive', 'sapsend.read', 'allow', N'Punto de partida de la plantilla.'),
      ('template', N'executive', 'meetings.recordings', 'allow', N'Punto de partida de la plantilla.');
    INSERT INTO dbo.agent_access_rule (scope, scope_key, target_kind, target, company, effect, reason, created_by)
      SELECT scope, scope_key, 'function', target, '*', effect, reason, N'system' FROM @seed;
    IF (SELECT COUNT(*) FROM dbo.agent_access_rule) <> 102 THROW 51003, N'Unexpected number of first rules', 1;
    INSERT INTO dbo.agent_access_log (action, after_json, changed_by) VALUES ('first-rules', N'{"rules":102}', N'system');
  END;

  IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_access_profile')) <> 9
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_access_log')) <> 6
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_access_proposal')) <> 9
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_access_rule')) <> 15
    THROW 51002, N'The agent access tables do not have the expected shape', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, COUNT(*) AS rules FROM dbo.agent_access_rule;
