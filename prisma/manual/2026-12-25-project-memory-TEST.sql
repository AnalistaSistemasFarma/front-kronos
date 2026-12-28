-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD.
-- Memory of a project: decisions, agreements, owners and open points, each with its source message, and the history of every change.
-- The members of the project see and correct it. Its agents add to it. Additive and idempotent: two new tables.
-- ORDER: before the code. ROLLBACK: 2026-12-25-project-memory-rollback.sql

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  IF OBJECT_ID(N'dbo.chat_project', N'U') IS NULL THROW 51001, N'chat_project is missing', 1;
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.chat_project_memory', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.chat_project_memory (
      id_memory INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_chat_project_memory PRIMARY KEY,
      id_project INT NOT NULL CONSTRAINT FK_chat_project_memory_project REFERENCES dbo.chat_project (id_project) ON DELETE CASCADE,
      kind VARCHAR(12) NOT NULL,
      body NVARCHAR(600) NOT NULL,
      responsible NVARCHAR(200) NULL,
      item_date DATE NOT NULL,
      status VARCHAR(12) NOT NULL CONSTRAINT DF_chat_project_memory_status DEFAULT ('active'),
      replaced_by INT NULL,
      -- Where it was said. NULL when a person wrote it here.
      id_conversation INT NULL,
      id_message INT NULL,
      -- Who wrote it: an agent, or the mail of a person.
      id_agent INT NULL,
      created_by NVARCHAR(320) NULL,
      created_at DATETIME2(3) NOT NULL CONSTRAINT DF_chat_project_memory_created DEFAULT (SYSUTCDATETIME()),
      updated_by NVARCHAR(320) NULL,
      updated_at DATETIME2(3) NULL,
      CONSTRAINT CK_chat_project_memory_kind CHECK (kind IN ('decision', 'agreement', 'owner', 'open_point', 'fact')),
      CONSTRAINT CK_chat_project_memory_status CHECK (status IN ('active', 'superseded', 'resolved', 'removed')),
      CONSTRAINT CK_chat_project_memory_author CHECK (id_agent IS NOT NULL OR created_by IS NOT NULL)
    );
    CREATE INDEX IX_chat_project_memory_project ON dbo.chat_project_memory (id_project, status, item_date DESC);
  END;

  IF OBJECT_ID(N'dbo.chat_project_memory_log', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.chat_project_memory_log (
      id_log INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_chat_project_memory_log PRIMARY KEY,
      id_project INT NOT NULL,
      id_memory INT NOT NULL,
      action VARCHAR(12) NOT NULL,
      before_text NVARCHAR(700) NULL,
      after_text NVARCHAR(700) NULL,
      changed_by NVARCHAR(320) NOT NULL,
      changed_at DATETIME2(3) NOT NULL CONSTRAINT DF_chat_project_memory_log_at DEFAULT (SYSUTCDATETIME())
    );
    CREATE INDEX IX_chat_project_memory_log_project ON dbo.chat_project_memory_log (id_project, id_log DESC);
  END;

  IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.chat_project_memory')) <> 15
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.chat_project_memory_log')) <> 8
    THROW 51002, N'The memory tables do not have the expected shape', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.chat_project_memory') AS chat_project_memory;
