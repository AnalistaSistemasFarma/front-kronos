/*
  MANUAL STEP (PROD) — NOT EXECUTED; requires Nicolás Rivera's authorization — Projects: suggested dates for EXISTING projects. 2026-12-10.
  DATABASE: KRONOSDB (production). The script stops on any other database.
  BEFORE: COPY_ONLY backup. Outside business hours (7:00-19:00).
  PREREQUISITE: 2026-12-10-project-schedule-PROD.sql (the columns).

  WHAT IT DOES (idempotent: only projects with start_date IS NULL are touched):
    start_date       = the day the project was created (created_at, UTC day, as the API reads it)
    planned_end_date = the latest end_date of its schedule tasks, when it is on or after start_date;
                       otherwise start_date + 30 days
    dates_suggested  = 1 (the project page asks the owner to confirm or edit them)
    status           = untouched (the column default is in_progress)
  Same rule as suggestScheduleDefaults() in lib/proyectos/schedule-rules.ts (unit tested).

  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, automatic validation
  (ROLLBACK + THROW on mismatch; COMMIT otherwise).
  ROLLBACK of the data: UPDATE dbo.chat_project SET start_date = NULL, planned_end_date = NULL, dates_suggested = 0
  WHERE dates_suggested = 1 (only rows nobody confirmed yet).
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB'
  THROW 53150, N'Unexpected database: this script is only for KRONOSDB (production).', 1;

IF COL_LENGTH(N'dbo.chat_project', N'start_date') IS NULL OR COL_LENGTH(N'dbo.chat_project', N'dates_suggested') IS NULL
  THROW 53151, N'The project schedule columns are missing: run 2026-12-10-project-schedule-PROD.sql first.', 1;

DECLARE @result TABLE (pending_before INT, updated INT, pending_after INT, invalid_after INT);

BEGIN TRANSACTION;

-- Dynamic SQL: the batch must compile even where the columns do not exist yet (the guard above
-- stops cleanly). INSERT ... EXEC captures the counts of the same statement that updates.
INSERT INTO @result (pending_before, updated, pending_after, invalid_after)
EXEC(N'
DECLARE @pending_before INT = (SELECT COUNT(*) FROM dbo.chat_project WITH (UPDLOCK, HOLDLOCK) WHERE start_date IS NULL);

UPDATE p
SET p.start_date = CAST(p.created_at AS DATE),
    p.planned_end_date = CASE
      WHEN t.max_end IS NOT NULL AND t.max_end >= CAST(p.created_at AS DATE) THEN t.max_end
      ELSE DATEADD(DAY, 30, CAST(p.created_at AS DATE))
    END,
    p.dates_suggested = 1
FROM dbo.chat_project p
OUTER APPLY (SELECT MAX(x.end_date) AS max_end FROM dbo.chat_project_task x WHERE x.id_project = p.id_project) t
WHERE p.start_date IS NULL;
DECLARE @updated INT = @@ROWCOUNT;

SELECT @pending_before,
       @updated,
       (SELECT COUNT(*) FROM dbo.chat_project WHERE start_date IS NULL OR planned_end_date IS NULL),
       (SELECT COUNT(*) FROM dbo.chat_project WHERE planned_end_date < start_date);
');

-- Validation: every pending project updated, none left without dates, no inverted range.
IF NOT EXISTS (SELECT 1 FROM @result WHERE updated = pending_before AND pending_after = 0 AND invalid_after = 0)
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53152, N'Validation failed: the counts do not match (projects without dates or an end before the start). Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database], r.pending_before, r.updated, r.pending_after AS projects_without_dates,
       r.invalid_after AS invalid_ranges, @@TRANCOUNT AS open_transactions
FROM @result r;
