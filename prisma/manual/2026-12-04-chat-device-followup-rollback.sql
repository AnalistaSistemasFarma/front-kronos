/*
  ROLLBACK — Chat: device of the sender and one notification per agent turn. 2026-12-04.
  Works on KRONOSDB_PRUEBAS or KRONOSDB. Run it ONLY AFTER the code that uses the columns was rolled
  back (Prisma reads every column of chat_message). Drops the stored devices and follow-up marks.
  BEFORE: COPY_ONLY backup.
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB')
  THROW 53034, N'Unexpected database.', 1;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'chat_message_client_device_ck')
  ALTER TABLE [dbo].[chat_message] DROP CONSTRAINT [chat_message_client_device_ck];
IF COL_LENGTH(N'dbo.chat_message', N'client_device') IS NOT NULL
  ALTER TABLE [dbo].[chat_message] DROP COLUMN [client_device];
IF COL_LENGTH(N'dbo.chat_message', N'is_followup') IS NOT NULL
  ALTER TABLE [dbo].[chat_message] DROP COLUMN [is_followup];

IF COL_LENGTH(N'dbo.chat_message', N'client_device') IS NOT NULL
   OR COL_LENGTH(N'dbo.chat_message', N'is_followup') IS NOT NULL
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53035, N'Validation failed: the columns are still there.', 1;
END;

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database],
       COL_LENGTH(N'dbo.chat_message', N'client_device') AS client_device_bytes,
       COL_LENGTH(N'dbo.chat_message', N'is_followup') AS is_followup_bytes;
