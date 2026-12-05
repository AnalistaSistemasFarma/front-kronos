/*
  ROLLBACK — «Grabar reunión» (meeting recorder). 2026-12-03.
  Works on KRONOSDB_PRUEBAS or KRONOSDB. Drops meeting_transcript, meeting_recording_chunk and
  meeting_recording with every recording row. The audio files on disk (MEETING_RECORDING_DIR) are
  not touched by this script: delete that folder by hand if you also want the audio gone.
  BEFORE: COPY_ONLY backup.
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB')
  THROW 53123, N'Unexpected database.', 1;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.meeting_transcript', N'U') IS NOT NULL DROP TABLE [dbo].[meeting_transcript];
IF OBJECT_ID(N'dbo.meeting_recording_chunk', N'U') IS NOT NULL DROP TABLE [dbo].[meeting_recording_chunk];
IF OBJECT_ID(N'dbo.meeting_recording', N'U') IS NOT NULL DROP TABLE [dbo].[meeting_recording];

IF OBJECT_ID(N'dbo.meeting_recording', N'U') IS NOT NULL
   OR OBJECT_ID(N'dbo.meeting_recording_chunk', N'U') IS NOT NULL
   OR OBJECT_ID(N'dbo.meeting_transcript', N'U') IS NOT NULL
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53124, N'Validation failed: a meeting recorder table is still there. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database], OBJECT_ID(N'dbo.meeting_recording', N'U') AS recording_table;
