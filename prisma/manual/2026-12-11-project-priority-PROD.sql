/*
  MANUAL STEP (PROD) — NOT EXECUTED; requires Nicolás Rivera's authorization and a deploy window —
  Projects: priority (critical, high, medium, low, none). 2026-12-11.
  DATABASE: KRONOSDB (production). The script stops on any other database.
  BEFORE: COPY_ONLY backup. Run OUTSIDE business hours (7:00-19:00): ALTER TABLE takes a short schema
  lock on chat_project (about 65 rows; metadata-only change, no table rewrite for a NULL column).
  Requested by Nicolás Rivera, SynerLink prod conversation 1, message 51744 (2026-12-11).

  WHAT IT DOES (idempotent; it only adds what is missing, no data changes):
    New column on dbo.chat_project:
      priority  NVARCHAR(10) NULL   'critical' | 'high' | 'medium' | 'low'; NULL = "Sin prioridad"
    CHECK constraint chat_project_priority_ck: NULL or one of the four values.
    Existing projects stay "Sin prioridad" (NULL). No index (65-100 rows, sorted in memory).

  ORDER: BEFORE the code (Prisma selects the column). The old code does not read it, so it can go first.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, automatic validation
  (ROLLBACK + THROW on mismatch; COMMIT otherwise). No transaction is left open.
  ROLLBACK: prisma/manual/2026-12-11-project-priority-rollback.sql (only AFTER the code is rolled back).
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB'
  THROW 53170, N'Unexpected database: this script is only for KRONOSDB (production).', 1;

IF OBJECT_ID(N'dbo.chat_project', N'U') IS NULL
  THROW 53171, N'The chat_project table is missing: the Projects module scripts must run first.', 1;

DECLARE @rows_before INT = (SELECT COUNT(*) FROM dbo.chat_project WITH (NOLOCK));

BEGIN TRANSACTION;

/* DDL-BLOCK-START */
IF COL_LENGTH(N'dbo.chat_project', N'priority') IS NULL
  ALTER TABLE dbo.chat_project ADD priority NVARCHAR(10) NULL;

-- The constraint references the new column: dynamic SQL so the batch compiles before it exists.
IF OBJECT_ID(N'dbo.chat_project_priority_ck', N'C') IS NULL
  EXEC(N'ALTER TABLE dbo.chat_project WITH CHECK ADD CONSTRAINT chat_project_priority_ck
    CHECK (priority IS NULL OR priority IN (N''critical'', N''high'', N''medium'', N''low''));');
/* DDL-BLOCK-END */

-- Validation: the column (nullable), the constraint, no invalid value and the same rows, or nothing stays.
DECLARE @columns INT = (
  SELECT COUNT(*) FROM sys.columns
  WHERE object_id = OBJECT_ID(N'dbo.chat_project') AND name = N'priority' AND is_nullable = 1);
DECLARE @checks INT = (
  SELECT COUNT(*) FROM sys.check_constraints
  WHERE parent_object_id = OBJECT_ID(N'dbo.chat_project') AND name = N'chat_project_priority_ck' AND is_disabled = 0 AND is_not_trusted = 0);
DECLARE @invalid INT;
EXEC sp_executesql
  N'SELECT @n = COUNT(*) FROM dbo.chat_project WHERE priority IS NOT NULL AND priority NOT IN (N''critical'', N''high'', N''medium'', N''low'');',
  N'@n INT OUTPUT', @n = @invalid OUTPUT;
DECLARE @rows_after INT = (SELECT COUNT(*) FROM dbo.chat_project);

IF @columns <> 1 OR @checks <> 1 OR @invalid <> 0 OR @rows_after <> @rows_before
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53172, N'Validation failed: the project priority column or constraint is incomplete. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database], @columns AS priority_columns, @checks AS priority_checks, @invalid AS invalid_values,
       @rows_after AS projects, @@TRANCOUNT AS open_transactions;
