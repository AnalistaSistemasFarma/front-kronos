/*
  ROLLBACK — Chat: edit and delete your own messages. 2026-12-03.
  Works on KRONOSDB_PRUEBAS or KRONOSDB. Drops chat_message_edit with its history.
  ⚠️ The edits and deletions already made STAY applied in chat_message.body (edited text, or '' for
  deleted messages); only the audit trail (original text) and the «editado» / «Mensaje eliminado»
  markers are lost. If the history matters, export chat_message_edit BEFORE running this.
  The chat keeps working without edit/delete. BEFORE: COPY_ONLY backup.
*/

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB')
  THROW 53124, N'Unexpected database.', 1;

BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.chat_message_edit', N'U') IS NOT NULL DROP TABLE [dbo].[chat_message_edit];

  IF OBJECT_ID(N'dbo.chat_message_edit', N'U') IS NOT NULL
    THROW 53125, N'Validation failed: chat_message_edit still exists. Nothing was changed.', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS [database], OBJECT_ID(N'dbo.chat_message_edit', N'U') AS edit_table;
