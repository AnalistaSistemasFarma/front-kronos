/*
  ROLLBACK — Nexo GSS: report views and report users. 2026-11-30.
  For KRONOSDB_PRUEBAS or KRONOSDB. Drops the nexo_report_* tables (with their views and
  users), the nexo_gss_config_read permission (and any client grants of it) and the external
  system «Nexo GSS» if no client uses it. The history in api_client_audit stays.
  NOTE: after this, Nexo GSS keeps its last good document on disk until it is deleted there.
  BEFORE: COPY_ONLY backup.
*/

SET XACT_ABORT ON;
SET NOCOUNT ON;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB')
  THROW 53014, N'Unexpected database.', 1;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.nexo_report_user_view', N'U') IS NOT NULL DROP TABLE [dbo].[nexo_report_user_view];
IF OBJECT_ID(N'dbo.nexo_report_user', N'U') IS NOT NULL DROP TABLE [dbo].[nexo_report_user];
IF OBJECT_ID(N'dbo.nexo_report_view', N'U') IS NOT NULL DROP TABLE [dbo].[nexo_report_view];

IF OBJECT_ID(N'dbo.api_client_permission_company', N'U') IS NOT NULL
  DELETE FROM [dbo].[api_client_permission_company] WHERE [permission_code] = N'nexo_gss_config_read';
IF OBJECT_ID(N'dbo.api_client_permission', N'U') IS NOT NULL
  DELETE FROM [dbo].[api_client_permission] WHERE [permission_code] = N'nexo_gss_config_read';
IF OBJECT_ID(N'dbo.api_permission', N'U') IS NOT NULL
  DELETE FROM [dbo].[api_permission] WHERE [code] = N'nexo_gss_config_read';

IF OBJECT_ID(N'dbo.api_external_system', N'U') IS NOT NULL
  DELETE s FROM [dbo].[api_external_system] s
   WHERE s.[name] = N'Nexo GSS'
     AND NOT EXISTS (SELECT 1 FROM [dbo].[api_client] c
                      WHERE c.[client_type] = N'otro' AND c.[subject_ref] = CAST(s.[id_api_external_system] AS NVARCHAR(120)));

COMMIT TRANSACTION;

SELECT DB_NAME() AS database_name,
       OBJECT_ID(N'dbo.nexo_report_view', N'U') AS report_view_table,
       (SELECT COUNT(*) FROM [dbo].[api_permission] WHERE [code] = N'nexo_gss_config_read') AS config_permission;
