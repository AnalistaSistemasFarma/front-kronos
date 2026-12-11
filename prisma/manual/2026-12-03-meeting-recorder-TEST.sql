/*
  MANUAL STEP (TEST) — «Grabar reunión» (meeting recorder). 2026-12-03.
  DATABASE: KRONOSDB_PRUEBAS (the script stops on any other database).

  WHAT IT IS: a person records a meeting from a chat or project thread. The audio goes up in ~30 s
  chunks to the server disk, a self-hosted Whisper worker transcribes it, and the transcript is handed
  to the thread's agent for the summary. Approved by Nicolás Rivera (SynerLink prod conv 1 msg 45989).

  WHAT IT DOES (idempotent; it only creates what is missing):
    NEW meeting_recording        one row per recording (status, owner, thread, job fields).
    NEW meeting_recording_chunk  one row per uploaded chunk (bytes live on disk, not in the database).
    NEW meeting_transcript       the transcript text and timestamped segments.
  Single batch, XACT_ABORT ON, LOCK_TIMEOUT 5000, validation with ROLLBACK + THROW, COMMIT.

  ORDER: BEFORE the code. Without these tables the rest of SynerLink works; the recorder answers that
  the script is missing.
  BEFORE: COPY_ONLY backup of the database. HOW TO RUN: SSMS (F5).
  ROLLBACK: prisma/manual/2026-12-03-meeting-recorder-rollback.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53120, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.meeting_recording', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[meeting_recording] (
    [id_recording] INT IDENTITY(1,1) NOT NULL,
    [id_conversation] INT NOT NULL,
    [id_project] INT NULL,
    [id_user] NVARCHAR(1000) NOT NULL,
    [title] NVARCHAR(200) NOT NULL,
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [meeting_recording_status_df] DEFAULT N'recording',
    [mime_type] NVARCHAR(100) NOT NULL,
    [with_meeting_audio] BIT NOT NULL CONSTRAINT [meeting_recording_with_meeting_audio_df] DEFAULT 0,
    [started_at] DATETIME2 NOT NULL CONSTRAINT [meeting_recording_started_at_df] DEFAULT CURRENT_TIMESTAMP,
    [ended_at] DATETIME2 NULL,
    [duration_ms] INT NULL,
    [total_bytes] BIGINT NOT NULL CONSTRAINT [meeting_recording_total_bytes_df] DEFAULT 0,
    [chunk_count] INT NOT NULL CONSTRAINT [meeting_recording_chunk_count_df] DEFAULT 0,
    [last_chunk_at] DATETIME2 NULL,
    [worker_id] NVARCHAR(100) NULL,
    [claimed_at] DATETIME2 NULL,
    [attempts] INT NOT NULL CONSTRAINT [meeting_recording_attempts_df] DEFAULT 0,
    [error] NVARCHAR(500) NULL,
    [id_message_summary] INT NULL,
    [summary_posted_at] DATETIME2 NULL,
    [audio_deleted_at] DATETIME2 NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [meeting_recording_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    [updated_at] DATETIME2 NOT NULL,
    CONSTRAINT [meeting_recording_pkey] PRIMARY KEY CLUSTERED ([id_recording]),
    CONSTRAINT [meeting_recording_status_ck] CHECK ([status] IN (N'recording', N'pending', N'transcribing', N'ready', N'error', N'canceled'))
  );
  CREATE NONCLUSTERED INDEX [meeting_recording_conversation_idx] ON [dbo].[meeting_recording]([id_conversation], [created_at]);
  CREATE NONCLUSTERED INDEX [meeting_recording_status_idx] ON [dbo].[meeting_recording]([status], [created_at]);
END;

IF OBJECT_ID(N'dbo.meeting_recording_chunk', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[meeting_recording_chunk] (
    [id_chunk] INT IDENTITY(1,1) NOT NULL,
    [id_recording] INT NOT NULL,
    [segment] INT NOT NULL,
    [seq] INT NOT NULL,
    [size_bytes] INT NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [meeting_recording_chunk_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [meeting_recording_chunk_pkey] PRIMARY KEY CLUSTERED ([id_chunk]),
    CONSTRAINT [meeting_recording_chunk_unique] UNIQUE NONCLUSTERED ([id_recording], [segment], [seq]),
    CONSTRAINT [meeting_recording_chunk_recording_fkey] FOREIGN KEY ([id_recording])
      REFERENCES [dbo].[meeting_recording]([id_recording]) ON DELETE CASCADE ON UPDATE NO ACTION
  );
END;

IF OBJECT_ID(N'dbo.meeting_transcript', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[meeting_transcript] (
    [id_transcript] INT IDENTITY(1,1) NOT NULL,
    [id_recording] INT NOT NULL,
    [language] NVARCHAR(10) NOT NULL,
    [text] NVARCHAR(MAX) NOT NULL,
    [segments_json] NVARCHAR(MAX) NULL,
    [model] NVARCHAR(100) NULL,
    [processing_ms] INT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [meeting_transcript_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [meeting_transcript_pkey] PRIMARY KEY CLUSTERED ([id_transcript]),
    CONSTRAINT [meeting_transcript_recording_unique] UNIQUE NONCLUSTERED ([id_recording]),
    CONSTRAINT [meeting_transcript_recording_fkey] FOREIGN KEY ([id_recording])
      REFERENCES [dbo].[meeting_recording]([id_recording]) ON DELETE CASCADE ON UPDATE NO ACTION
  );
END;

-- Validation: the three tables must exist; otherwise nothing stays.
IF OBJECT_ID(N'dbo.meeting_recording', N'U') IS NULL
   OR OBJECT_ID(N'dbo.meeting_recording_chunk', N'U') IS NULL
   OR OBJECT_ID(N'dbo.meeting_transcript', N'U') IS NULL
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53121, N'Validation failed: a meeting recorder table is missing. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database],
       OBJECT_ID(N'dbo.meeting_recording', N'U') AS recording_table,
       OBJECT_ID(N'dbo.meeting_recording_chunk', N'U') AS chunk_table,
       OBJECT_ID(N'dbo.meeting_transcript', N'U') AS transcript_table;
