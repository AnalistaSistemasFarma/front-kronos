-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD after the database name changes.
-- Questions between agents that the server carries: permissions, their history, questions, approval cards, reports, who opened the texts and which agents
-- ask for their questions.
-- Without rows in agent_talk_permission nobody has a direct permission. The code also needs AGENT_TALKS=on, so the tables alone
-- change nothing. Independent of dbo.agent_link: that model is for two agents of one computer.
-- Dates are UTC (datetime2). Additive and idempotent: eight new tables, no change to an existing one.
-- ORDER: before AGENT_TALKS=on. ROLLBACK: 2026-12-30-agent-talks-rollback.sql, after AGENT_TALKS is off.

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  IF OBJECT_ID(N'dbo.agent', N'U') IS NULL THROW 51001, N'agent is missing', 1;
  IF OBJECT_ID(N'dbo.agent_profile', N'U') IS NULL THROW 51001, N'agent_profile is missing', 1;
  BEGIN TRANSACTION;

  -- id_to NULL: every agent, also the ones that arrive later. topics_json: [{"topic","companies"}], companies null = all.
  IF OBJECT_ID(N'dbo.agent_talk_permission', N'U') IS NULL
    CREATE TABLE dbo.agent_talk_permission (
      id_permission INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_talk_permission PRIMARY KEY,
      id_from INT NOT NULL CONSTRAINT FK_agent_talk_permission_from REFERENCES dbo.agent (id_agent),
      id_to INT NULL CONSTRAINT FK_agent_talk_permission_to REFERENCES dbo.agent (id_agent),
      is_blocked BIT NOT NULL,
      all_topics BIT NOT NULL,
      topics_json NVARCHAR(2000) NOT NULL,
      max_per_day INT NOT NULL,
      ends_at DATETIME2(3) NULL,
      changed_by NVARCHAR(255) NOT NULL,
      changed_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_talk_permission_changed_at DEFAULT (SYSUTCDATETIME()),
      CONSTRAINT UQ_agent_talk_permission UNIQUE (id_from, id_to),
      CONSTRAINT CK_agent_talk_permission_agents CHECK (id_to IS NULL OR id_from <> id_to),
      CONSTRAINT CK_agent_talk_permission_topics CHECK (ISJSON(topics_json) = 1),
      CONSTRAINT CK_agent_talk_permission_all CHECK (all_topics = 0 OR id_to IS NULL),
      CONSTRAINT CK_agent_talk_permission_limit CHECK (max_per_day BETWEEN 1 AND 1000)
    );

  IF OBJECT_ID(N'dbo.agent_talk_log', N'U') IS NULL
    CREATE TABLE dbo.agent_talk_log (
      id_log BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_talk_log PRIMARY KEY,
      id_from INT NOT NULL,
      id_to INT NULL,
      before_json NVARCHAR(3000) NULL,
      after_json NVARCHAR(3000) NOT NULL,
      id_card BIGINT NULL,
      changed_by NVARCHAR(255) NOT NULL,
      changed_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_talk_log_changed_at DEFAULT (SYSUTCDATETIME())
    );

  IF OBJECT_ID(N'dbo.agent_talk_card', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.agent_talk_card (
      id_card BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_talk_card PRIMARY KEY,
      id_from INT NOT NULL CONSTRAINT FK_agent_talk_card_from REFERENCES dbo.agent (id_agent),
      id_to INT NOT NULL CONSTRAINT FK_agent_talk_card_to REFERENCES dbo.agent (id_agent),
      topic VARCHAR(40) NOT NULL,
      company VARCHAR(20) NULL,
      status VARCHAR(10) NOT NULL,
      decided_by NVARCHAR(255) NULL,
      decided_at DATETIME2(3) NULL,
      created_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_talk_card_created_at DEFAULT (SYSUTCDATETIME()),
      expires_at DATETIME2(3) NOT NULL,
      CONSTRAINT CK_agent_talk_card_status CHECK (status IN ('open', 'once', 'always', 'no', 'expired'))
    );
    CREATE INDEX IX_agent_talk_card_to ON dbo.agent_talk_card (id_to, status, expires_at);
    CREATE INDEX IX_agent_talk_card_from ON dbo.agent_talk_card (id_from, status);
  END;

  IF OBJECT_ID(N'dbo.agent_talk_request', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.agent_talk_request (
      id_request BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_talk_request PRIMARY KEY,
      id_from INT NOT NULL CONSTRAINT FK_agent_talk_request_from REFERENCES dbo.agent (id_agent),
      id_to INT NOT NULL CONSTRAINT FK_agent_talk_request_to REFERENCES dbo.agent (id_agent),
      id_person NVARCHAR(191) NOT NULL,
      person_name NVARCHAR(255) NOT NULL,
      person_email NVARCHAR(255) NOT NULL,
      id_conversation INT NOT NULL,
      id_message INT NOT NULL,
      request_key VARCHAR(64) NOT NULL,
      question_hash CHAR(64) NOT NULL,
      topic VARCHAR(40) NOT NULL,
      company VARCHAR(20) NULL,
      question NVARCHAR(MAX) NULL,
      answer NVARCHAR(MAX) NULL,
      status VARCHAR(10) NOT NULL,
      result VARCHAR(20) NULL,
      route VARCHAR(10) NOT NULL,
      id_card BIGINT NULL CONSTRAINT FK_agent_talk_request_card REFERENCES dbo.agent_talk_card (id_card),
      attempts INT NOT NULL CONSTRAINT DF_agent_talk_request_attempts DEFAULT (0),
      lease_token CHAR(36) NULL,
      lease_until DATETIME2(3) NULL,
      created_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_talk_request_created_at DEFAULT (SYSUTCDATETIME()),
      acked_at DATETIME2(3) NULL,
      finished_at DATETIME2(3) NULL,
      expires_at DATETIME2(3) NOT NULL,
      text_until DATETIME2(3) NOT NULL,
      told_at DATETIME2(3) NULL,
      CONSTRAINT UQ_agent_talk_request_key UNIQUE (id_from, request_key),
      CONSTRAINT CK_agent_talk_request_status CHECK (status IN ('waiting', 'pending', 'claimed', 'working', 'answered', 'refused', 'expired', 'failed')),
      CONSTRAINT CK_agent_talk_request_texts CHECK (answer IS NULL OR question IS NOT NULL),
      CONSTRAINT CK_agent_talk_request_route CHECK (route IN ('direct', 'card', 'none'))
    );
    CREATE INDEX IX_agent_talk_request_claim ON dbo.agent_talk_request (id_to, status, expires_at);
    CREATE INDEX IX_agent_talk_request_from ON dbo.agent_talk_request (id_from, created_at);
    CREATE INDEX IX_agent_talk_request_card ON dbo.agent_talk_request (id_card);
    CREATE INDEX IX_agent_talk_request_status ON dbo.agent_talk_request (status, expires_at);
    CREATE INDEX IX_agent_talk_request_text ON dbo.agent_talk_request (text_until) WHERE question IS NOT NULL;
  END;

  IF OBJECT_ID(N'dbo.agent_talk_text_access', N'U') IS NULL
    CREATE TABLE dbo.agent_talk_text_access (
      id_access BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_talk_text_access PRIMARY KEY,
      id_request BIGINT NOT NULL CONSTRAINT FK_agent_talk_text_access_request REFERENCES dbo.agent_talk_request (id_request),
      read_by NVARCHAR(255) NOT NULL,
      read_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_talk_text_access_read_at DEFAULT (SYSUTCDATETIME())
    );

  -- Information that a person sends from the own agent to another one. A refused report keeps no text.
  IF OBJECT_ID(N'dbo.agent_talk_report', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.agent_talk_report (
      id_report BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_talk_report PRIMARY KEY,
      id_from INT NOT NULL CONSTRAINT FK_agent_talk_report_from REFERENCES dbo.agent (id_agent),
      id_to INT NOT NULL CONSTRAINT FK_agent_talk_report_to REFERENCES dbo.agent (id_agent),
      id_person NVARCHAR(191) NOT NULL,
      person_name NVARCHAR(255) NOT NULL,
      person_email NVARCHAR(255) NOT NULL,
      id_conversation INT NOT NULL,
      id_message INT NOT NULL,
      request_key VARCHAR(64) NOT NULL,
      body_hash CHAR(64) NOT NULL,
      topic VARCHAR(40) NOT NULL,
      company VARCHAR(20) NULL,
      is_urgent BIT NOT NULL,
      body NVARCHAR(MAX) NULL,
      status VARCHAR(10) NOT NULL,
      result VARCHAR(20) NULL,
      created_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_talk_report_created_at DEFAULT (SYSUTCDATETIME()),
      text_until DATETIME2(3) NOT NULL,
      CONSTRAINT UQ_agent_talk_report_key UNIQUE (id_from, request_key),
      CONSTRAINT CK_agent_talk_report_status CHECK (status IN ('received', 'refused')),
      CONSTRAINT CK_agent_talk_report_refused CHECK (status = 'received' OR body IS NULL)
    );
    CREATE INDEX IX_agent_talk_report_to ON dbo.agent_talk_report (id_to, created_at);
    CREATE INDEX IX_agent_talk_report_person ON dbo.agent_talk_report (id_person, created_at);
    CREATE INDEX IX_agent_talk_report_text ON dbo.agent_talk_report (text_until) WHERE body IS NOT NULL;
  END;

  -- told: the agent told it to this person. chat: this person read it through the agent. audit: opened in the audit.
  IF OBJECT_ID(N'dbo.agent_talk_report_reading', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.agent_talk_report_reading (
      id_reading BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_talk_report_reading PRIMARY KEY,
      id_report BIGINT NOT NULL CONSTRAINT FK_agent_talk_report_reading_report REFERENCES dbo.agent_talk_report (id_report),
      id_reader NVARCHAR(191) NOT NULL,
      kind VARCHAR(10) NOT NULL,
      read_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_talk_report_reading_read_at DEFAULT (SYSUTCDATETIME()),
      CONSTRAINT CK_agent_talk_report_reading_kind CHECK (kind IN ('told', 'chat', 'audit'))
    );
    CREATE UNIQUE INDEX UX_agent_talk_report_reading_told ON dbo.agent_talk_report_reading (id_report, id_reader) WHERE kind = 'told';
  END;

  -- The last time that each agent asked for its questions. Without a recent one, nobody waits for its answer.
  IF OBJECT_ID(N'dbo.agent_talk_presence', N'U') IS NULL
    CREATE TABLE dbo.agent_talk_presence (
      id_agent INT NOT NULL CONSTRAINT PK_agent_talk_presence PRIMARY KEY CONSTRAINT FK_agent_talk_presence_agent REFERENCES dbo.agent (id_agent),
      last_poll_at DATETIME2(3) NOT NULL
    );

  IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_talk_permission')) <> 10
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_talk_log')) <> 8
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_talk_card')) <> 10
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_talk_request')) <> 27
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_talk_text_access')) <> 4
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_talk_report')) <> 18
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_talk_report_reading')) <> 5
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_talk_presence')) <> 2
    THROW 51002, N'The agent talk tables do not have the expected shape', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, name FROM sys.tables WHERE name LIKE 'agent[_]talk[_]%' ORDER BY name;
