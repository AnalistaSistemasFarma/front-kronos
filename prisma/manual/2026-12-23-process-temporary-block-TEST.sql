-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD.
-- Temporary block of a flow: while a row is in force nobody can create a request in that process.
-- Dates are UTC (datetime2). There is no job: a block ends by itself because every reader compares ends_at.
-- Additive and idempotent: one new table, no existing object changes. Audit goes to the existing process_category_change_log.
-- ORDER: before the code. ROLLBACK: 2026-12-23-process-temporary-block-rollback.sql

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  IF OBJECT_ID(N'dbo.process_category_change_log', N'U') IS NULL THROW 51001, N'process_category_change_log is missing', 1;
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.process_block', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.process_block (
      id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_process_block PRIMARY KEY,
      id_process_category INT NOT NULL CONSTRAINT FK_process_block_process_category REFERENCES dbo.process_category (id),
      reason NVARCHAR(300) NOT NULL,
      starts_at DATETIME2(3) NOT NULL,
      ends_at DATETIME2(3) NOT NULL,
      created_by NVARCHAR(255) NOT NULL,
      created_at DATETIME2(3) NOT NULL CONSTRAINT DF_process_block_created_at DEFAULT (SYSUTCDATETIME()),
      updated_by NVARCHAR(255) NULL,
      updated_at DATETIME2(3) NULL,
      cancelled_by NVARCHAR(255) NULL,
      cancelled_at DATETIME2(3) NULL,
      CONSTRAINT CK_process_block_reason CHECK (LEN(reason) > 0),
      CONSTRAINT CK_process_block_dates CHECK (ends_at > starts_at)
    );
    CREATE INDEX IX_process_block_process ON dbo.process_block (id_process_category, ends_at) INCLUDE (starts_at, cancelled_at, reason);
  END;

  -- Validation: exact shape or nothing.
  IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.process_block')) <> 11
     OR (SELECT COUNT(*) FROM sys.check_constraints WHERE parent_object_id = OBJECT_ID(N'dbo.process_block')) <> 2
     OR (SELECT COUNT(*) FROM sys.foreign_keys WHERE parent_object_id = OBJECT_ID(N'dbo.process_block')) <> 1
     OR INDEXPROPERTY(OBJECT_ID(N'dbo.process_block'), N'IX_process_block_process', 'IndexID') IS NULL
    THROW 51002, N'process_block does not have the expected shape', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.process_block') AS process_block, (SELECT COUNT(*) FROM dbo.process_block) AS blocks;
