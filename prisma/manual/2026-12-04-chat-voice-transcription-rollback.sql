/*
  ROLLBACK — chat voice notes transcribed by the company's own Whisper. 2026-12-04.
  Works on KRONOSDB_PRUEBAS or KRONOSDB. Drops chat_voice_transcription with every job row. The
  transcripts already written into chat_message.body stay (they are part of the messages).
  FIRST: empty CHAT_VOICE_STT_PROVIDER (or set it to 'deepgram') and restart the app; with the
  variable at 'whisper-local' and no table, the agents' inbox fails.
  BEFORE: COPY_ONLY backup.
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB')
  THROW 53133, N'Unexpected database.', 1;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.chat_voice_transcription', N'U') IS NOT NULL DROP TABLE [dbo].[chat_voice_transcription];

IF OBJECT_ID(N'dbo.chat_voice_transcription', N'U') IS NOT NULL
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53134, N'Validation failed: chat_voice_transcription is still there. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database], OBJECT_ID(N'dbo.chat_voice_transcription', N'U') AS voice_transcription_table;
