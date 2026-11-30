/*
  REVERSA — Nexo GSS: vistas y usuarios de reportes. 2026-11-30.
  Sirve para KRONOSDB_PRUEBAS o KRONOSDB. Borra las tablas nexo_report_* (con sus vistas y
  usuarios), el permiso nexo_gss_config_read (y lo que los clientes tuvieran marcado de él) y el
  sistema externo «Nexo GSS» si ningún cliente lo usa. El historial en api_client_audit se queda.
  OJO: al quitarlo, Nexo GSS sigue con su último documento bueno en disco hasta que se borre allá.
  ANTES: respaldo COPY_ONLY.
*/

SET XACT_ABORT ON;
SET NOCOUNT ON;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB')
  THROW 53014, N'Base no esperada.', 1;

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

SELECT DB_NAME() AS base,
       OBJECT_ID(N'dbo.nexo_report_view', N'U') AS tabla_vistas,
       (SELECT COUNT(*) FROM [dbo].[api_permission] WHERE [code] = N'nexo_gss_config_read') AS permiso_config;
