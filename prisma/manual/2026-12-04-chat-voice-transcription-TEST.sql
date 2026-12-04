/*
  MANUAL STEP (TEST) — chat voice notes transcribed by the company's own Whisper. 2026-12-04.
  DATABASE: KRONOSDB_PRUEBAS (the script stops on any other database).

  WHAT IT IS: every chat voice note gets a transcription job for the self-hosted worker of «Grabar
  reunión» (no third party). The message waits for the text (up to CHAT_VOICE_STT_HOLD_MS) before it
  goes to the agents, so every agent receives the audio AND the transcript. Approved by Nicolás Rivera
  (SynerLink prod conv 1 msg 46266).

  WHAT IT DOES (idempotent; it only creates what is missing):
    NEW chat_voice_transcription   one row per voice note: status, hold time, worker lease, transcript.
  chat_message gets NO new column (its covering inbox index stays as it is).
  Single batch, XACT_ABORT ON, LOCK_TIMEOUT 5000, validation with ROLLBACK + THROW, COMMIT.

  ORDER: BEFORE setting CHAT_VOICE_STT_PROVIDER=whisper-local. With the variable empty the code never
  touches this table. BEFORE: COPY_ONLY backup. HOW TO RUN: SSMS (F5).
  ROLLBACK: prisma/manual/2026-12-04-chat-voice-transcription-rollback.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53130, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.chat_voice_transcription', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[chat_voice_transcription] (
    [id_message] INT NOT NULL,
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [chat_voice_transcription_status_df] DEFAULT N'pending',
    [duration_ms] INT NOT NULL,
    [hold_until] DATETIME2 NOT NULL,
    [attempts] INT NOT NULL CONSTRAINT [chat_voice_transcription_attempts_df] DEFAULT 0,
    [worker_id] NVARCHAR(100) NULL,
    [claimed_at] DATETIME2 NULL,
    [transcript] NVARCHAR(MAX) NULL,
    [model] NVARCHAR(100) NULL,
    [processing_ms] INT NULL,
    [error] NVARCHAR(500) NULL,
    [id_followup_message] INT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [chat_voice_transcription_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    [completed_at] DATETIME2 NULL,
    CONSTRAINT [chat_voice_transcription_pkey] PRIMARY KEY CLUSTERED ([id_message]),
    CONSTRAINT [chat_voice_transcription_status_ck] CHECK ([status] IN (N'pending', N'processing', N'done', N'empty', N'error')),
    CONSTRAINT [chat_voice_transcription_id_message_fkey] FOREIGN KEY ([id_message])
      REFERENCES [dbo].[chat_message]([id]) ON DELETE CASCADE ON UPDATE NO ACTION
  );
  CREATE NONCLUSTERED INDEX [chat_voice_transcription_queue_idx]
    ON [dbo].[chat_voice_transcription]([status], [duration_ms], [id_message]);
END;

-- Validation: table, primary key, foreign key and queue index must exist; otherwise nothing stays.
IF OBJECT_ID(N'dbo.chat_voice_transcription', N'U') IS NULL
   OR OBJECT_ID(N'dbo.chat_voice_transcription_id_message_fkey', N'F') IS NULL
   OR NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'chat_voice_transcription_queue_idx'
                  AND object_id = OBJECT_ID(N'dbo.chat_voice_transcription'))
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53131, N'Validation failed: chat_voice_transcription is incomplete. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database],
       OBJECT_ID(N'dbo.chat_voice_transcription', N'U') AS voice_transcription_table,
       (SELECT COUNT(*) FROM [dbo].[chat_voice_transcription]) AS row_count;
