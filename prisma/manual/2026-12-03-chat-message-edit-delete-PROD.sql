/*
  MANUAL STEP (PROD) — Chat: edit and delete your own messages. 2026-12-03.
  Requested by Nicolás Rivera (SynerLink conv 1, msg 45430).
  DATABASE: KRONOSDB (the script stops on any other database).

  WHAT IT IS: a person can edit (text only) or delete (soft delete) a message they wrote in the chat
  (direct threads, groups, person-to-person and project threads). Agents' messages cannot be edited
  or deleted by anyone.

  WHAT IT DOES (ADDITIVE and IDEMPOTENT; it only creates what is missing):
    NEW table chat_message_edit — one row per change: the text before the change (audit), the new
    text, who and when, client IP / user agent, and the notice message posted for an agent that had
    already received the original. chat_message does NOT change (no columns, no CHECK, no index):
    the application overwrites chat_message.body (edit: new text; delete: '') and keeps the original
    text in chat_message_edit. The DB row of the message is never deleted; OneDrive files are never
    deleted.

  VALIDATION: after the DDL, the table, its 3 indexes, its CHECK and its FK must exist; otherwise
  ROLLBACK + THROW. No data is copied or changed.

  ORDER: BEFORE the code. Without this table the chat keeps working exactly as before (no edit or
  delete; the API answers that the script is missing).
  BEFORE: COPY_ONLY backup of the database. HOW TO RUN: SSMS (F5). ONLY in the authorized release window, after validating it in TEST.
  ROLLBACK: prisma/manual/2026-12-03-chat-message-edit-delete-rollback.sql
*/

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB')
  THROW 53123, N'Unexpected database: this script is only for KRONOSDB.', 1;

IF OBJECT_ID(N'dbo.chat_message', N'U') IS NULL
  THROW 53121, N'The chat_message table is missing: the chat module scripts must run first.', 1;

BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.chat_message_edit', N'U') IS NULL
  BEGIN
    CREATE TABLE [dbo].[chat_message_edit] (
      [id]                INT            IDENTITY(1,1) NOT NULL,
      [id_message]        INT            NOT NULL,
      [id_conversation]   INT            NOT NULL,
      [action]            NVARCHAR(10)   NOT NULL,
      [previous_text]     NVARCHAR(MAX)  NOT NULL,
      [new_text]          NVARCHAR(MAX)  NULL,
      [edited_by]         NVARCHAR(1000) NOT NULL,
      [edited_at]         DATETIME2      NOT NULL CONSTRAINT [chat_message_edit_edited_at_df] DEFAULT CURRENT_TIMESTAMP,
      [id_notice_message] INT            NULL,
      [client_ip]         NVARCHAR(64)   NULL,
      [user_agent]        NVARCHAR(400)  NULL,
      CONSTRAINT [chat_message_edit_pkey] PRIMARY KEY CLUSTERED ([id]),
      CONSTRAINT [chat_message_edit_id_message_fkey] FOREIGN KEY ([id_message])
        REFERENCES [dbo].[chat_message]([id]) ON DELETE CASCADE ON UPDATE NO ACTION,
      CONSTRAINT [chat_message_edit_action_ck] CHECK ([action] IN (N'edit', N'delete'))
    );
  END;

  IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'chat_message_edit_message_idx' AND object_id = OBJECT_ID(N'dbo.chat_message_edit'))
    CREATE NONCLUSTERED INDEX [chat_message_edit_message_idx] ON [dbo].[chat_message_edit]([id_message], [id]);
  IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'chat_message_edit_conversation_idx' AND object_id = OBJECT_ID(N'dbo.chat_message_edit'))
    CREATE NONCLUSTERED INDEX [chat_message_edit_conversation_idx] ON [dbo].[chat_message_edit]([id_conversation], [id]);
  IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'chat_message_edit_notice_idx' AND object_id = OBJECT_ID(N'dbo.chat_message_edit'))
    CREATE NONCLUSTERED INDEX [chat_message_edit_notice_idx] ON [dbo].[chat_message_edit]([id_notice_message]);

  -- Validation: everything must be there, or nothing stays.
  IF OBJECT_ID(N'dbo.chat_message_edit', N'U') IS NULL
     OR (SELECT COUNT(*) FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.chat_message_edit')
           AND name IN (N'chat_message_edit_message_idx', N'chat_message_edit_conversation_idx', N'chat_message_edit_notice_idx')) <> 3
     OR NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'chat_message_edit_action_ck')
     OR NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'chat_message_edit_id_message_fkey')
    THROW 53122, N'Validation failed: chat_message_edit is incomplete. Nothing was applied.', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS [database],
       OBJECT_ID(N'dbo.chat_message_edit', N'U') AS edit_table,
       (SELECT COUNT(*) FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.chat_message_edit') AND name LIKE N'chat_message_edit[_]%idx') AS indexes,
       (SELECT COUNT(*) FROM [dbo].[chat_message_edit]) AS edit_rows;
