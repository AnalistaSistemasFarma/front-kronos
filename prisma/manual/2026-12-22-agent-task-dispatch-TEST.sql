-- Agent task dispatch: queue, switches and settings. TEST database, with the pilot seed.
-- The global switch stays OFF; turn it on with a separate, approved script after the deploy.
-- Rollback: 2026-12-22-agent-task-dispatch-rollback.sql
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, 'Wrong database for this script.', 1;
IF OBJECT_ID(N'dbo.agent_task_dispatch', N'U') IS NOT NULL THROW 51001, 'agent_task_dispatch already exists. Nothing was changed.', 1;
BEGIN TRANSACTION;

CREATE TABLE dbo.agent_task_dispatch_setting (
  id_setting INT NOT NULL CONSTRAINT PK_agent_task_dispatch_setting PRIMARY KEY CONSTRAINT CK_agent_task_dispatch_setting_single CHECK (id_setting = 1),
  enabled BIT NOT NULL CONSTRAINT DF_atd_setting_enabled DEFAULT (0),
  environment_label NVARCHAR(40) NOT NULL,
  response_timeout_minutes INT NOT NULL CONSTRAINT DF_atd_setting_timeout DEFAULT (30),
  resend_after_minutes INT NOT NULL CONSTRAINT DF_atd_setting_resend DEFAULT (12),
  quota_far_hours FLOAT NOT NULL CONSTRAINT DF_atd_setting_far DEFAULT (4),
  quota_probe_minutes INT NOT NULL CONSTRAINT DF_atd_setting_probe DEFAULT (10),
  settle_seconds INT NOT NULL CONSTRAINT DF_atd_setting_settle DEFAULT (30),
  max_per_request_day INT NOT NULL CONSTRAINT DF_atd_setting_request DEFAULT (6),
  max_per_agent_hour INT NOT NULL CONSTRAINT DF_atd_setting_agent DEFAULT (30),
  alert_user_id NVARCHAR(450) NULL,
  alert_prefix NVARCHAR(40) NULL,
  alert_daily_limit INT NULL,
  lease_owner NVARCHAR(100) NULL,
  lease_until DATETIME2(3) NULL,
  updated_at DATETIME2(3) NOT NULL CONSTRAINT DF_atd_setting_updated DEFAULT (SYSUTCDATETIME())
);

CREATE TABLE dbo.agent_task_dispatch_agent (
  id_agent INT NOT NULL CONSTRAINT PK_agent_task_dispatch_agent PRIMARY KEY
    CONSTRAINT FK_atd_agent_agent REFERENCES dbo.agent (id_agent),
  id_user NVARCHAR(450) NOT NULL CONSTRAINT UQ_agent_task_dispatch_agent_user UNIQUE,
  enabled BIT NOT NULL CONSTRAINT DF_atd_agent_enabled DEFAULT (0),
  id_conversation INT NULL,
  last_seen_at DATETIME2(3) NULL
);

CREATE TABLE dbo.agent_task_dispatch_process (
  id_process_category INT NOT NULL CONSTRAINT PK_agent_task_dispatch_process PRIMARY KEY,
  enabled BIT NOT NULL CONSTRAINT DF_atd_process_enabled DEFAULT (0),
  response_timeout_minutes INT NULL,
  alert_user_id NVARCHAR(450) NULL
);

CREATE TABLE dbo.agent_task_dispatch (
  id_dispatch BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_task_dispatch PRIMARY KEY,
  id_request_general INT NOT NULL,
  id_task_request INT NOT NULL,
  id_task INT NOT NULL,
  id_process_category INT NOT NULL,
  id_agent INT NOT NULL,
  activation_no INT NOT NULL,
  status NVARCHAR(20) NOT NULL CONSTRAINT CK_agent_task_dispatch_status
    CHECK (status IN (N'pending', N'notified', N'in_progress', N'waiting_quota', N'needs_attention', N'completed', N'cancelled')),
  reason NVARCHAR(30) NULL,
  created_at DATETIME2(3) NOT NULL CONSTRAINT DF_atd_created DEFAULT (SYSUTCDATETIME()),
  notified_at DATETIME2(3) NULL,
  id_message INT NULL,
  started_at DATETIME2(3) NULL,
  last_activity_at DATETIME2(3) NULL,
  attempt_count INT NOT NULL CONSTRAINT DF_atd_attempts DEFAULT (0),
  next_attempt_at DATETIME2(3) NULL,
  resend_count INT NOT NULL CONSTRAINT DF_atd_resends DEFAULT (0),
  quota_reset_at DATETIME2(3) NULL,
  resume_at DATETIME2(3) NULL,
  resumed_at DATETIME2(3) NULL,
  attention_at DATETIME2(3) NULL,
  alerted_at DATETIME2(3) NULL,
  closed_at DATETIME2(3) NULL,
  updated_at DATETIME2(3) NOT NULL CONSTRAINT DF_atd_updated DEFAULT (SYSUTCDATETIME()),
  CONSTRAINT UQ_agent_task_dispatch_activation UNIQUE (id_task_request, activation_no)
);
CREATE UNIQUE INDEX UX_agent_task_dispatch_open ON dbo.agent_task_dispatch (id_task_request) WHERE closed_at IS NULL;
CREATE INDEX IX_agent_task_dispatch_request ON dbo.agent_task_dispatch (id_request_general, created_at);
CREATE INDEX IX_agent_task_dispatch_agent ON dbo.agent_task_dispatch (id_agent, created_at);

INSERT INTO dbo.agent_task_dispatch_setting (id_setting, enabled, environment_label, alert_user_id, alert_prefix, alert_daily_limit)
SELECT 1, 0, N'PRUEBAS', u.id, N'Prueba', 2 FROM dbo.[user] u WHERE u.email = N'nicolas.rivera@gsslatam.com';

INSERT INTO dbo.agent_task_dispatch_agent (id_agent, id_user, enabled)
SELECT a.id_agent, u.id, 1 FROM dbo.agent a CROSS JOIN dbo.[user] u
WHERE a.code = N'laura' AND u.email = N'agente.lexa@gsslatam.com';

INSERT INTO dbo.agent_task_dispatch_process (id_process_category, enabled)
SELECT id, 1 FROM dbo.process_category WHERE id IN (248, 259, 260, 261, 262, 263, 264, 265, 266) AND process LIKE N'%(piloto IA)';

IF (SELECT COUNT(*) FROM dbo.agent_task_dispatch_setting) <> 1
  THROW 51002, 'Validation failed: settings row.', 1;
IF (SELECT COUNT(*) FROM dbo.agent_task_dispatch_agent) <> 1 OR (SELECT COUNT(*) FROM dbo.agent_task_dispatch_process) <> 9
  THROW 51003, 'Validation failed: pilot seed.', 1;

COMMIT TRANSACTION;
SELECT (SELECT enabled FROM dbo.agent_task_dispatch_setting) AS global_enabled,
       (SELECT COUNT(*) FROM dbo.agent_task_dispatch_agent WHERE enabled = 1) AS agents_enabled,
       (SELECT COUNT(*) FROM dbo.agent_task_dispatch_process WHERE enabled = 1) AS processes_enabled;
