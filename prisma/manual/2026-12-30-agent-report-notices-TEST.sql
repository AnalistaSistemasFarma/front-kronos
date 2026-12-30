-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD after the database name changes.
-- Which chat message told each reader about each report between agents. The message keeps only a reference: the text stays in
-- dbo.agent_talk_report, so it ends there for every screen at the same time.
-- agent_talk_answer_notice: the line that tells an operator that the agent answered an authorized question. A setting turns it on.
-- Dates are UTC (datetime2). Additive and idempotent: two new tables, no change to an existing one. Without them the code tells the reports as before.
-- ORDER: after 2026-12-30-agent-talks. This script goes before the code that uses it.
-- After the installation, the server tells each reader ONE more time every report of the last 3 days that still has its text, in groups up to 20,
-- also when the agent already told it: only the records of the new table count.
-- ROLLBACK: 2026-12-30-agent-report-notices-rollback.sql. It must run before 2026-12-30-agent-talks-rollback.sql.

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  IF OBJECT_ID(N'dbo.agent_talk_report', N'U') IS NULL THROW 51001, N'agent_talk_report is missing', 1;
  BEGIN TRANSACTION;

  -- new: the first notice of a report. summary: the review of the day. seen_at: the person had the text in front. id_message has no foreign key: a deleted chat keeps its record.
  IF OBJECT_ID(N'dbo.agent_talk_report_notice', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.agent_talk_report_notice (
      id_report BIGINT NOT NULL CONSTRAINT FK_agent_talk_report_notice_report REFERENCES dbo.agent_talk_report (id_report),
      id_reader NVARCHAR(191) NOT NULL,
      kind VARCHAR(10) NOT NULL,
      id_message INT NOT NULL,
      created_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_talk_report_notice_created_at DEFAULT (SYSUTCDATETIME()),
      seen_at DATETIME2(3) NULL,
      CONSTRAINT PK_agent_talk_report_notice PRIMARY KEY (id_report, id_reader, kind),
      CONSTRAINT CK_agent_talk_report_notice_kind CHECK (kind IN ('new', 'summary'))
    );
    CREATE INDEX IX_agent_talk_report_notice_message ON dbo.agent_talk_report_notice (id_message, id_reader);
    CREATE INDEX IX_agent_talk_report_notice_reader ON dbo.agent_talk_report_notice (id_reader, kind, created_at);
  END;

  IF OBJECT_ID(N'dbo.agent_talk_answer_notice', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.agent_talk_answer_notice (
      id_request BIGINT NOT NULL CONSTRAINT PK_agent_talk_answer_notice PRIMARY KEY
        CONSTRAINT FK_agent_talk_answer_notice_request REFERENCES dbo.agent_talk_request (id_request),
      id_reader NVARCHAR(191) NOT NULL,
      id_message INT NOT NULL,
      created_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_talk_answer_notice_created_at DEFAULT (SYSUTCDATETIME())
    );
    CREATE INDEX IX_agent_talk_answer_notice_reader ON dbo.agent_talk_answer_notice (id_reader, created_at);
    CREATE INDEX IX_agent_talk_answer_notice_message ON dbo.agent_talk_answer_notice (id_message);
  END;

  IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_talk_report_notice')) <> 6
    OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_talk_answer_notice')) <> 4
    THROW 51002, N'The notice tables do not have the expected shape', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, name FROM sys.tables WHERE name IN (N'agent_talk_report_notice', N'agent_talk_answer_notice') ORDER BY name;
