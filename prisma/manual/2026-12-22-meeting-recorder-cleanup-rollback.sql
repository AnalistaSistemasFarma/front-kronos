/*
  ROLLBACK of 2026-12-22-meeting-recorder-cleanup. Run it only AFTER reverting the code.
  Deleted meetings stay hidden (their status is 'canceled'); the list of who removed a meeting from
  their own chat and who deleted it is lost.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53264, N'Unexpected database for this script.', 1;

BEGIN TRANSACTION;
DROP TABLE IF EXISTS dbo.meeting_recording_dismissal;
ALTER TABLE dbo.meeting_recording DROP COLUMN IF EXISTS deleted_at, deleted_by;
IF OBJECT_ID(N'dbo.meeting_recording_dismissal', N'U') IS NOT NULL
   OR COL_LENGTH(N'dbo.meeting_recording', N'deleted_at') IS NOT NULL
   OR COL_LENGTH(N'dbo.meeting_recording', N'deleted_by') IS NOT NULL
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53265, N'Validation failed: nothing was changed.', 1;
END;
COMMIT TRANSACTION;
SELECT @@TRANCOUNT AS open_transactions;
