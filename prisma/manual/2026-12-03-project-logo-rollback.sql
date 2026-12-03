/*
  ROLLBACK — Projects: logo per project. 2026-12-03.
  Works on KRONOSDB_PRUEBAS or KRONOSDB. Drops chat_project_logo with every uploaded logo.
  Projects keep working and show their initials again.
  BEFORE: COPY_ONLY backup.
*/

SET XACT_ABORT ON;
SET NOCOUNT ON;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB')
  THROW 53023, N'Unexpected database.', 1;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.chat_project_logo', N'U') IS NOT NULL DROP TABLE [dbo].[chat_project_logo];

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database], OBJECT_ID(N'dbo.chat_project_logo', N'U') AS logo_table;
