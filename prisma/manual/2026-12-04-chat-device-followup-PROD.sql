/*
  MANUAL STEP (PROD) — Chat: device of the sender and one notification per agent turn. 2026-12-04.
  DATABASE: KRONOSDB (the script stops on any other database).

  WHAT IT IS (request from Nicolás Rivera, SynerLink conversation 1, messages 47272/47274):
    - Agents answer phone-style or computer-style depending on the device of the person, so each
      person message stores the device it was written from ('mobile' = phone or tablet, 'desktop').
    - Agents narrate their work with short chat messages. A quick extra bubble of the same agent in
      the same turn is marked as a follow-up: it sends no push and is not counted as unread.

  WHAT IT DOES (idempotent; it only adds what is missing). Two NULLABLE columns on chat_message:
    client_device NVARCHAR(16) NULL  + CHECK (NULL, 'mobile' or 'desktop')
    is_followup   BIT NULL
  Adding a NULLABLE column without default is a metadata-only change in SQL Server: no table
  rewrite, no long lock. Existing rows stay NULL (= unknown device / normal message).

  ORDER: BEFORE the code (Prisma reads every column of chat_message: without them the chat fails).
  The blue/green deploy checks schema.prisma against the database and stops if they are missing.
  BEFORE: COPY_ONLY backup of the database. HOW TO RUN: SSMS (F5). ONLY in the authorized release window, after validating it in TEST.
  ROLLBACK: prisma/manual/2026-12-04-chat-device-followup-rollback.sql (only AFTER the code is rolled back).
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB')
  THROW 53033, N'Unexpected database: this script is only for KRONOSDB.', 1;

SET XACT_ABORT ON;

IF OBJECT_ID(N'dbo.chat_message', N'U') IS NULL
  THROW 53031, N'The chat_message table is missing.', 1;

BEGIN TRANSACTION;

IF COL_LENGTH(N'dbo.chat_message', N'client_device') IS NULL
  ALTER TABLE [dbo].[chat_message] ADD [client_device] NVARCHAR(16) NULL;

IF COL_LENGTH(N'dbo.chat_message', N'is_followup') IS NULL
  ALTER TABLE [dbo].[chat_message] ADD [is_followup] BIT NULL;

COMMIT TRANSACTION;

-- The CHECK goes in its own batch: the column must exist when the statement is compiled.
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'chat_message_client_device_ck')
  EXEC (N'ALTER TABLE [dbo].[chat_message] WITH CHECK ADD CONSTRAINT [chat_message_client_device_ck]
          CHECK ([client_device] IS NULL OR [client_device] IN (N''mobile'', N''desktop''))');

-- Automatic validation: both columns and the CHECK must exist, or the script fails loudly.
IF COL_LENGTH(N'dbo.chat_message', N'client_device') IS NULL
   OR COL_LENGTH(N'dbo.chat_message', N'is_followup') IS NULL
   OR NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'chat_message_client_device_ck')
  THROW 53032, N'Validation failed: chat_message.client_device / is_followup / CHECK missing.', 1;

SELECT DB_NAME() AS [database],
       COL_LENGTH(N'dbo.chat_message', N'client_device') AS client_device_bytes,
       COL_LENGTH(N'dbo.chat_message', N'is_followup') AS is_followup_bytes;
