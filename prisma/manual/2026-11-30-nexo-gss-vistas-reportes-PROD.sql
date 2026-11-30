/*
  PASE MANUAL (PROD) — Nexo GSS: vistas y usuarios de reportes administrados desde SynerLink. 2026-11-30.
  BASE: KRONOSDB (el script se detiene en cualquier otra base).

  QUÉ ES: Nexo GSS (antes «API SAP») publica vistas de SAP a «usuarios de reportes» (Power Automate)
  que entran con POST /b1s/v1/Login como en el Service Layer. SynerLink pasa a ser la fuente de
  verdad: se administran en API SAP → Gestión de la API SAP → «Vistas y reportes», y Nexo GSS
  descarga la configuración firmada en GET /api/integrations/nexo-gss/config.

  QUÉ HACE (idempotente; solo crea lo que falta, no borra ni cambia lo que exista):
    tablas NUEVAS nexo_report_view, nexo_report_user y nexo_report_user_view (solo se desactiva,
    no se borra); el permiso de API nexo_gss_config_read (plataforma «Nexo GSS», de consulta) en
    api_permission; y el sistema externo «Nexo GSS» en api_external_system (para crear su cliente).
    La contraseña de los usuarios NUNCA se guarda: solo su hash bcrypt (costo 12).
    El nombre del usuario es único sin distinguir mayúsculas (columna calculada name_key).

  REQUISITO: antes, los scripts de Permisos API (2026-11-09-permisos-api, 2026-11-11-permisos-api-nivel-acceso).
  ORDEN: ANTES del código. Sin estas tablas la pantalla «Vistas y reportes» muestra el aviso de que
  falta el script y la ruta de configuración responde 503 (Nexo GSS sigue con su último documento bueno).
  ANTES: respaldo COPY_ONLY de la base. CÓMO CORRERLO: SSMS (F5). SOLO en la ventana autorizada del pase, después de validarlo en PRUEBAS.
  REVERSA: prisma/manual/2026-11-30-nexo-gss-vistas-reportes-reversa.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB')
  THROW 53012, N'Base no esperada: este script es solo para KRONOSDB.', 1;

SET XACT_ABORT ON;

IF OBJECT_ID(N'dbo.api_permission', N'U') IS NULL OR OBJECT_ID(N'dbo.api_client_audit', N'U') IS NULL
  THROW 53013, N'Faltan las tablas de Permisos API: primero el script 2026-11-09-permisos-api.', 1;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.nexo_report_view', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[nexo_report_view] (
    [id_nexo_report_view] INT NOT NULL IDENTITY(1,1),
    -- ^[A-Za-z_][A-Za-z0-9_]{0,90}B1SLQuery$ (lo valida SynerLink; Nexo GSS lo vuelve a validar).
    [name] NVARCHAR(100) NOT NULL,
    -- Clave de empresa de Nexo GSS: FARMALOGICA, ONELATAM, GSS, ABAMIA, MEDITRACK, KELAB, BIOSELECT, RYAN.
    [company] NVARCHAR(20) NOT NULL,
    -- 1 a 5 campos de la lista separados por coma, cada uno con « desc» opcional.
    [order_by] NVARCHAR(700) NOT NULL,
    -- Lista JSON de campos (1 a 200).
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
    -- Único sin distinguir mayúsculas, sin depender de la intercalación de la base.
    [name_key] AS LOWER([name]) PERSISTED,
    [company] NVARCHAR(20) NOT NULL,
    -- bcrypt $2a$/$2b$, costo 12. Nunca la contraseña.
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

-- Permiso de API con el que Nexo GSS descarga la configuración (plataforma «Nexo GSS», solo consulta).
IF NOT EXISTS (SELECT 1 FROM [dbo].[api_permission] WHERE [code] = N'nexo_gss_config_read')
BEGIN
  IF COL_LENGTH(N'dbo.api_permission', N'access_kind') IS NOT NULL
    -- EXEC: access_kind se valida al correr, no al compilar el lote.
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

-- Sistema externo para el cliente de API «Nexo GSS» (tipo «Otro»).
IF OBJECT_ID(N'dbo.api_external_system', N'U') IS NOT NULL
  INSERT INTO [dbo].[api_external_system] ([name], [description], [active], [created_by])
  SELECT N'Nexo GSS', N'API de datos de SAP de GSS (antes «API SAP»). Descarga la configuración de vistas y reportes.', 1, N'script 2026-11-30-nexo-gss-vistas-reportes'
  WHERE NOT EXISTS (SELECT 1 FROM [dbo].[api_external_system] WHERE [name] = N'Nexo GSS');

COMMIT TRANSACTION;

SELECT DB_NAME() AS base,
       (SELECT COUNT(*) FROM [dbo].[nexo_report_view]) AS vistas,
       (SELECT COUNT(*) FROM [dbo].[nexo_report_user]) AS usuarios,
       (SELECT COUNT(*) FROM [dbo].[api_permission] WHERE [code] = N'nexo_gss_config_read') AS permiso_config;
