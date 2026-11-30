/*
  MANUAL STEP (PROD) — Nexo GSS: report views and report users managed from SynerLink. 2026-11-30.
  DATABASE: KRONOSDB (the script stops on any other database).

  WHAT IT IS: Nexo GSS (formerly «API SAP») publishes SAP views to «report users» (Power Automate)
  that sign in with POST /b1s/v1/Login, like in the Service Layer. SynerLink becomes the source of
  truth: they are managed in API SAP → Gestión de la API SAP → «Vistas y reportes», and Nexo GSS
  downloads the signed configuration from GET /api/integrations/nexo-gss/config.

  WHAT IT DOES (idempotent; it only creates what is missing, it does not delete or change existing objects):
    NEW tables nexo_report_view, nexo_report_user and nexo_report_user_view (rows are only
    deactivated, never deleted); the API permission nexo_gss_config_read (platform «Nexo GSS», read
    access) in api_permission; and the external system «Nexo GSS» in api_external_system (to create its client).
    User passwords are NEVER stored: only their bcrypt hash (cost 12).
    The user name is unique case-insensitively (computed column name_key).

  REQUIRES: the API Permissions scripts first (2026-11-09-permisos-api, 2026-11-11-permisos-api-nivel-acceso).
  ORDER: BEFORE the code. Without these tables the «Vistas y reportes» screen shows a notice that the
  script is missing and the configuration route returns 503 (Nexo GSS keeps its last good document).
  BEFORE: COPY_ONLY backup of the database. HOW TO RUN: SSMS (F5). ONLY in the authorized release window, after it is validated in TEST.
  ROLLBACK: prisma/manual/2026-11-30-nexo-gss-report-views-rollback.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB')
  THROW 53012, N'Unexpected database: this script is only for KRONOSDB.', 1;

SET XACT_ABORT ON;

IF OBJECT_ID(N'dbo.api_permission', N'U') IS NULL OR OBJECT_ID(N'dbo.api_client_audit', N'U') IS NULL
  THROW 53013, N'API Permissions tables are missing: run the 2026-11-09-permisos-api script first.', 1;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.nexo_report_view', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[nexo_report_view] (
    [id_nexo_report_view] INT NOT NULL IDENTITY(1,1),
    -- ^[A-Za-z_][A-Za-z0-9_]{0,90}B1SLQuery$ (SynerLink validates it; Nexo GSS validates it again).
    [name] NVARCHAR(100) NOT NULL,
    -- Nexo GSS company key: FARMALOGICA, ONELATAM, GSS, ABAMIA, MEDITRACK, KELAB, BIOSELECT, RYAN.
    [company] NVARCHAR(20) NOT NULL,
    -- 1 to 5 fields from the list, comma-separated, each one with an optional « desc».
    [order_by] NVARCHAR(700) NOT NULL,
    -- JSON list of fields (1 to 200).
    [fields] NVARCHAR(MAX) NOT NULL,
    [active] BIT NOT NULL CONSTRAINT [nexo_report_view_active_df] DEFAULT 1,
    [created_by] NVARCHAR(320) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [nexo_report_view_created_at_df] DEFAULT SYSUTCDATETIME(),
    [updated_by] NVARCHAR(320) NULL,
    [updated_at] DATETIME2 NULL,
    CONSTRAINT [nexo_report_view_pkey] PRIMARY KEY CLUSTERED ([id_nexo_report_view]),
    CONSTRAINT [nexo_report_view_name_key] UNIQUE NONCLUSTERED ([name])
  );
END;

IF OBJECT_ID(N'dbo.nexo_report_user', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[nexo_report_user] (
    [id_nexo_report_user] INT NOT NULL IDENTITY(1,1),
    -- ^[A-Za-z0-9_.-]{3,50}$
    [name] NVARCHAR(50) NOT NULL,
    -- Unique case-insensitively, without depending on the database collation.
    [name_key] AS LOWER([name]) PERSISTED,
    [company] NVARCHAR(20) NOT NULL,
    -- bcrypt $2a$/$2b$, cost 12. Never the password.
    [password_hash] NVARCHAR(100) NOT NULL,
    [active] BIT NOT NULL CONSTRAINT [nexo_report_user_active_df] DEFAULT 1,
    [created_by] NVARCHAR(320) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [nexo_report_user_created_at_df] DEFAULT SYSUTCDATETIME(),
    [updated_by] NVARCHAR(320) NULL,
    [updated_at] DATETIME2 NULL,
    CONSTRAINT [nexo_report_user_pkey] PRIMARY KEY CLUSTERED ([id_nexo_report_user]),
    CONSTRAINT [nexo_report_user_name_key] UNIQUE NONCLUSTERED ([name_key])
  );
END;

IF OBJECT_ID(N'dbo.nexo_report_user_view', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[nexo_report_user_view] (
    [id_nexo_report_user] INT NOT NULL,
    [id_nexo_report_view] INT NOT NULL,
    CONSTRAINT [nexo_report_user_view_pkey] PRIMARY KEY CLUSTERED ([id_nexo_report_user], [id_nexo_report_view]),
    CONSTRAINT [nexo_report_user_view_user_fkey] FOREIGN KEY ([id_nexo_report_user]) REFERENCES [dbo].[nexo_report_user]([id_nexo_report_user]) ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT [nexo_report_user_view_view_fkey] FOREIGN KEY ([id_nexo_report_view]) REFERENCES [dbo].[nexo_report_view]([id_nexo_report_view]) ON DELETE NO ACTION ON UPDATE NO ACTION
  );
  CREATE NONCLUSTERED INDEX [nexo_report_user_view_view_idx] ON [dbo].[nexo_report_user_view]([id_nexo_report_view]);
END;

-- API permission that Nexo GSS uses to download the configuration (platform «Nexo GSS», read only).
IF NOT EXISTS (SELECT 1 FROM [dbo].[api_permission] WHERE [code] = N'nexo_gss_config_read')
BEGIN
  IF COL_LENGTH(N'dbo.api_permission', N'access_kind') IS NOT NULL
    -- EXEC: access_kind is resolved at run time, not when the batch compiles.
    EXEC(N'INSERT INTO [dbo].[api_permission] ([code], [system], [group_label], [label], [description], [active], [display_order], [access_kind])
          VALUES (N''nexo_gss_config_read'', N''nexo_gss'', N''Configuración'', N''Descargar vistas y usuarios de reportes'',
                  N''Nexo GSS descarga la configuración firmada de vistas y usuarios de reportes (GET /api/integrations/nexo-gss/config). Solo para el cliente «Nexo GSS».'',
                  1, 910, N''consulta'')');
  ELSE
    INSERT INTO [dbo].[api_permission] ([code], [system], [group_label], [label], [description], [active], [display_order])
    VALUES (N'nexo_gss_config_read', N'nexo_gss', N'Configuración', N'Descargar vistas y usuarios de reportes',
            N'Nexo GSS descarga la configuración firmada de vistas y usuarios de reportes (GET /api/integrations/nexo-gss/config). Solo para el cliente «Nexo GSS».',
            1, 910);
END;

-- External system for the «Nexo GSS» API client (type «Otro»).
IF OBJECT_ID(N'dbo.api_external_system', N'U') IS NOT NULL
  INSERT INTO [dbo].[api_external_system] ([name], [description], [active], [created_by])
  SELECT N'Nexo GSS', N'API de datos de SAP de GSS (antes «API SAP»). Descarga la configuración de vistas y reportes.', 1, N'script 2026-11-30-nexo-gss-report-views'
  WHERE NOT EXISTS (SELECT 1 FROM [dbo].[api_external_system] WHERE [name] = N'Nexo GSS');

COMMIT TRANSACTION;

SELECT DB_NAME() AS database_name,
       (SELECT COUNT(*) FROM [dbo].[nexo_report_view]) AS report_views,
       (SELECT COUNT(*) FROM [dbo].[nexo_report_user]) AS report_users,
       (SELECT COUNT(*) FROM [dbo].[api_permission] WHERE [code] = N'nexo_gss_config_read') AS config_permission;
