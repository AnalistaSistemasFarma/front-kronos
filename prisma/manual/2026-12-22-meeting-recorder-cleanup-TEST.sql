/*
  APPLY (TEST) - "Grabar reunión": remove a meeting from the chat and delete it. 2026-12-22.
  Requested by Nicolás Rivera, SynerLink conversation 1, message 60099.

  WHAT IT DOES (idempotent, additive; the current code keeps working with it):
    meeting_recording.deleted_at / deleted_by   NEW nullable columns: who deleted the meeting and when.
    meeting_recording_dismissal                 NEW table: the meeting is hidden from the pinned area of
                                                the chat for ONE person (nothing is deleted).
  ORDER: BEFORE the code (Prisma reads the two new columns).
  Reversal: 2026-12-22-meeting-recorder-cleanup-rollback.sql.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53261, N'Unexpected database for this script.', 1;
IF OBJECT_ID(N'dbo.meeting_recording', N'U') IS NULL
  THROW 53262, N'meeting_recording is missing: run 2026-12-03-meeting-recorder first.', 1;

BEGIN TRANSACTION;

IF COL_LENGTH(N'dbo.meeting_recording', N'deleted_at') IS NULL
  ALTER TABLE dbo.meeting_recording ADD deleted_at DATETIME2 NULL;
IF COL_LENGTH(N'dbo.meeting_recording', N'deleted_by') IS NULL
  ALTER TABLE dbo.meeting_recording ADD deleted_by NVARCHAR(1000) NULL;

IF OBJECT_ID(N'dbo.meeting_recording_dismissal', N'U') IS NULL
  CREATE TABLE dbo.meeting_recording_dismissal (
    id_recording INT           NOT NULL,
    id_user      NVARCHAR(191) NOT NULL,
    dismissed_at DATETIME2     NOT NULL CONSTRAINT meeting_recording_dismissal_dismissed_at_df DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT meeting_recording_dismissal_pkey PRIMARY KEY CLUSTERED (id_recording, id_user),
    CONSTRAINT meeting_recording_dismissal_recording_fkey FOREIGN KEY (id_recording)
      REFERENCES dbo.meeting_recording (id_recording) ON DELETE CASCADE ON UPDATE NO ACTION
  );

IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.meeting_recording')
      AND name IN (N'deleted_at', N'deleted_by') AND is_nullable = 1) <> 2
   OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.meeting_recording_dismissal')) <> 3
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53263, N'Validation failed: nothing was changed.', 1;
END;
COMMIT TRANSACTION;

SELECT DB_NAME() AS database_name,
       COL_LENGTH(N'dbo.meeting_recording', N'deleted_at') AS deleted_at_bytes,
       OBJECT_ID(N'dbo.meeting_recording_dismissal', N'U') AS dismissal_table,
       @@TRANCOUNT AS open_transactions;
