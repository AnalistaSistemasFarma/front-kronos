/*
  MANUAL STEP (PROD) — NOT EXECUTED — seed of the «Catálogo de datos». 2026-12-10.
  DATABASE: KRONOSDB (production). Run AFTER 2026-12-10-data-catalog-PROD.sql and the my-dashboards PROD seed, outside office hours.
  Authorized by Nicolás Rivera, SynerLink testing conversation 6, messages 1769–1772.

  WHAT IT DOES (idempotent):
    1. Subprocess «Catálogo de datos» (/process/data-catalog, process Administración), granted ONLY to
       Nicolás Rivera in GSS. It is the admin permission of the catalog screen.
    2. Catalog configuration of the existing source my_requests (data_source 1) over the approved view
       dbo.vw_dashboard_my_requests: 17 fields, 4 row rules (viewer companies; open requests only;
       requester OR responsible). override_code = 0: the code source keeps serving page 1 until an
       administrator turns the switch on («Reemplaza la versión en código»).
    3. New catalog-only source requests_history («Historial de mis solicitudes»): the same view
       WITHOUT the open-only rule (open and closed requests), INACTIVE until the code is deployed
       (an administrator activates it in the screen), same access as my_requests
       (anyone with the «Mis tableros» menu; rows are only their own).
    4. One change-log row per source (created_by = Nicolás).

  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK+THROW.
  ROLLBACK: 2026-12-10-data-catalog-seed-rollback-TEST.sql with the database check changed to KRONOSDB.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB'
  THROW 53211, N'Unexpected database: this script is only for KRONOSDB (production).', 1;
IF OBJECT_ID(N'dbo.data_catalog_source', N'U') IS NULL
  THROW 53212, N'Run 2026-12-10-data-catalog-PROD.sql first.', 1;

DECLARE @nico NVARCHAR(255) = (SELECT TOP 1 id FROM dbo.[user] WHERE LOWER(email) = N'nicolas.rivera@gsslatam.com');
DECLARE @gss INT = (SELECT TOP 1 id_company FROM dbo.company WHERE LTRIM(RTRIM(company)) = N'GSS');
DECLARE @admProcess INT = (SELECT TOP 1 id_process FROM dbo.process WHERE process = N'Administración' ORDER BY id_process);
DECLARE @srcRequests INT = (SELECT id_data_source FROM dbo.data_source WHERE source_key = N'my_requests');
IF @nico IS NULL OR @gss IS NULL OR @admProcess IS NULL OR @srcRequests IS NULL
  THROW 53213, N'Missing prerequisite (Nicolás, GSS, process Administración or data_source my_requests).', 1;

BEGIN TRANSACTION;

-- 1. Admin subprocess, only Nicolás in GSS -------------------------------------------------------
DECLARE @url NVARCHAR(200) = N'/process/data-catalog';
DECLARE @sub INT = (SELECT TOP 1 id_subprocess FROM dbo.subprocess WHERE subprocess_url = @url ORDER BY id_subprocess);
IF @sub IS NULL
BEGIN
  INSERT INTO dbo.subprocess (subprocess, id_process, subprocess_url) VALUES (N'Catálogo de datos', @admProcess, @url);
  SET @sub = SCOPE_IDENTITY();
END;
INSERT INTO dbo.subprocess_user_company (id_subprocess, id_company_user)
SELECT @sub, cu.id_company_user FROM dbo.company_user cu
 WHERE cu.id_user = @nico AND cu.id_company = @gss
   AND NOT EXISTS (SELECT 1 FROM dbo.subprocess_user_company x WHERE x.id_subprocess = @sub AND x.id_company_user = cu.id_company_user);

-- 2. my_requests over the approved view ----------------------------------------------------------
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_source WHERE id_data_source = @srcRequests)
  INSERT INTO dbo.data_catalog_source (id_data_source, origin_type, origin_connection, origin_object, date_column, max_lookback_months, max_facts, summary_label, override_code, version, updated_by)
  VALUES (@srcRequests, N'sql_view', N'kronos', N'dbo.vw_dashboard_my_requests', N'created_at', 24, 5000, N'Solicitudes abiertas', 0, 1, @nico);

DECLARE @fields TABLE (column_name NVARCHAR(128) NULL, derivation NVARCHAR(40) NULL, field_key NVARCHAR(32), label NVARCHAR(80), kind NVARCHAR(12), data_type NVARCHAR(12),
  allowed_aggs NVARCHAR(60) NULL, default_agg NVARCHAR(10) NULL, sensitivity NVARCHAR(12), is_filterable BIT, is_groupable BIT, is_list BIT, hierarchies NVARCHAR(200) NULL, format NVARCHAR(12), sort_order INT);
INSERT INTO @fields VALUES
  (N'request_id',      NULL,                   N'id',              N'N.º',              N'dimension', N'number', NULL,                 NULL,    N'normal', 0, 0, 1, NULL,                      N'text',   10),
  (N'subject',         NULL,                   N'subject',         N'Asunto',           N'dimension', N'text',   NULL,                 NULL,    N'normal', 0, 0, 1, NULL,                      N'text',   20),
  (N'process',         NULL,                   N'process',         N'Proceso',          N'dimension', N'text',   NULL,                 NULL,    N'normal', 1, 1, 1, N'process:2,sla:2',        N'text',   30),
  (N'responsible',     NULL,                   N'responsible',     N'Responsable',      N'dimension', N'text',   NULL,                 NULL,    N'normal', 0, 0, 1, NULL,                      N'text',   40),
  (N'company',         NULL,                   N'company',         N'Empresa',          N'dimension', N'text',   NULL,                 NULL,    N'normal', 1, 1, 1, N'process:1',              N'text',   50),
  (N'status',          NULL,                   N'status',          N'Estado',           N'dimension', N'text',   NULL,                 NULL,    N'normal', 1, 1, 1, N'process:3',              N'text',   60),
  (N'created_at',      NULL,                   N'created_at',      N'Creada',           N'dimension', N'date',   NULL,                 NULL,    N'normal', 0, 0, 1, NULL,                      N'date',   70),
  (N'age_days',        NULL,                   N'age_days',        N'Días',             N'measure',   N'number', N'avg,min,max,sum',   N'avg',  N'normal', 0, 0, 1, NULL,                      N'number', 80),
  (N'request_label',   NULL,                   N'request',         N'Solicitud',        N'dimension', N'text',   NULL,                 NULL,    N'normal', 0, 1, 0, N'process:4,sla:3',        N'text',   90),
  (N'request_id',      NULL,                   N'requests',        N'Solicitudes',      N'measure',   N'number', N'count',             N'count',N'normal', 0, 0, 0, NULL,                      N'count', 100),
  (NULL,               N'request_sla_status',  N'sla_status',      N'ANS',              N'dimension', N'text',   NULL,                 NULL,    N'normal', 1, 1, 0, N'sla:1',                  N'text',  110),
  (NULL,               N'request_days_to_due', N'days_to_due',     N'Días para vencer', N'measure',   N'number', N'min,avg,max',       N'min',  N'normal', 0, 0, 0, NULL,                      N'number',120),
  (N'requester',       NULL,                   N'requester',       N'Solicitante',      N'dimension', N'text',   NULL,                 NULL,    N'normal', 1, 1, 0, NULL,                      N'text',  130),
  (N'current_task',    NULL,                   N'current_task',    N'Tarea actual',     N'dimension', N'text',   NULL,                 NULL,    N'normal', 1, 1, 0, NULL,                      N'text',  140),
  (N'assignee',        NULL,                   N'assignee',        N'Asignado a',       N'dimension', N'text',   NULL,                 NULL,    N'normal', 1, 1, 0, NULL,                      N'text',  150),
  (N'resolved_at',     NULL,                   N'resolved_at',     N'Resuelta',         N'dimension', N'date',   NULL,                 NULL,    N'normal', 0, 1, 0, NULL,                      N'date',  160),
  (N'resolution_days', NULL,                   N'resolution_days', N'Días para resolver',N'measure',  N'number', N'avg,min,max',       N'avg',  N'normal', 0, 0, 0, NULL,                      N'number',170);

INSERT INTO dbo.data_catalog_field (id_data_source, column_name, derivation, field_key, label, kind, data_type, allowed_aggs, default_agg, sensitivity, is_filterable, is_groupable, is_list, hierarchies, format, sort_order)
SELECT @srcRequests, f.column_name, f.derivation, f.field_key, f.label, f.kind, f.data_type, f.allowed_aggs, f.default_agg, f.sensitivity, f.is_filterable, f.is_groupable, f.is_list, f.hierarchies, f.format, f.sort_order
  FROM @fields f
 WHERE NOT EXISTS (SELECT 1 FROM dbo.data_catalog_field x WHERE x.id_data_source = @srcRequests AND x.field_key = f.field_key);

IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_row_rule WHERE id_data_source = @srcRequests)
  INSERT INTO dbo.data_catalog_row_rule (id_data_source, rule_type, rule_key, column_name, mapping, note, created_by) VALUES
    (@srcRequests, N'company',     NULL,            N'id_company',      NULL,              N'Only the companies of the viewer', @nico),
    (@srcRequests, N'fixed',       NULL,            N'is_open',         N'{"values":[1]}', N'Open requests only (not Resuelto, Cancelado, En Borrador)', @nico),
    (@srcRequests, N'user_column', N'requester',    N'requester_id',    NULL,              N'The viewer created the request', @nico),
    (@srcRequests, N'user_column', N'responsible',  N'responsible_ids', N'{"list":true}',  N'The viewer is responsible of a linked process', @nico);

IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_change_log WHERE source_key = N'my_requests' AND entity = N'source' AND action = N'create')
  INSERT INTO dbo.data_catalog_change_log (id_data_source, source_key, entity, action, changed_by, detail)
  VALUES (@srcRequests, N'my_requests', N'source', N'create', @nico, N'{"seed":"2026-12-10-data-catalog-seed-TEST.sql","view":"dbo.vw_dashboard_my_requests","override_code":false}');

-- 3. requests_history: catalog-only source, open and closed requests ------------------------------
DECLARE @srcHistory INT = (SELECT id_data_source FROM dbo.data_source WHERE source_key = N'requests_history');
IF @srcHistory IS NULL
BEGIN
  INSERT INTO dbo.data_source (source_key, label, description, owner_area, company_scope, id_company, allowed_columns, excluded_columns, row_filter, max_rows, active)
  VALUES (N'requests_history', N'Historial de mis solicitudes', N'Solicitudes abiertas y cerradas donde la persona es solicitante o responsable (catálogo de datos).',
          N'Tecnología', N'viewer', NULL, N'', NULL, N'catalog', 200, 0);
  SET @srcHistory = SCOPE_IDENTITY();
END;
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_source WHERE id_data_source = @srcHistory)
  INSERT INTO dbo.data_catalog_source (id_data_source, origin_type, origin_connection, origin_object, date_column, max_lookback_months, max_facts, summary_label, override_code, version, updated_by)
  VALUES (@srcHistory, N'sql_view', N'kronos', N'dbo.vw_dashboard_my_requests', N'created_at', 24, 5000, N'Solicitudes', 0, 1, @nico);
INSERT INTO dbo.data_catalog_field (id_data_source, column_name, derivation, field_key, label, kind, data_type, allowed_aggs, default_agg, sensitivity, is_filterable, is_groupable, is_list, hierarchies, format, sort_order)
SELECT @srcHistory, f.column_name, f.derivation, f.field_key, f.label, f.kind, f.data_type, f.allowed_aggs, f.default_agg, f.sensitivity, f.is_filterable, f.is_groupable,
       CASE WHEN f.field_key IN (N'resolved_at', N'resolution_days') THEN 1 ELSE f.is_list END, f.hierarchies, f.format, f.sort_order
  FROM @fields f
 WHERE NOT EXISTS (SELECT 1 FROM dbo.data_catalog_field x WHERE x.id_data_source = @srcHistory AND x.field_key = f.field_key);
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_row_rule WHERE id_data_source = @srcHistory)
  INSERT INTO dbo.data_catalog_row_rule (id_data_source, rule_type, rule_key, column_name, mapping, note, created_by) VALUES
    (@srcHistory, N'company',     NULL,           N'id_company',      NULL,             N'Only the companies of the viewer', @nico),
    (@srcHistory, N'user_column', N'requester',   N'requester_id',    NULL,             N'The viewer created the request', @nico),
    (@srcHistory, N'user_column', N'responsible', N'responsible_ids', N'{"list":true}', N'The viewer is responsible of a linked process', @nico);
IF NOT EXISTS (SELECT 1 FROM dbo.data_source_access WHERE id_data_source = @srcHistory)
  INSERT INTO dbo.data_source_access (id_data_source, note, created_by)
  VALUES (@srcHistory, N'Anyone with the Mis tableros menu (rows are only their own requests)', @nico);
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_change_log WHERE source_key = N'requests_history' AND entity = N'source' AND action = N'create')
  INSERT INTO dbo.data_catalog_change_log (id_data_source, source_key, entity, action, changed_by, detail)
  VALUES (@srcHistory, N'requests_history', N'source', N'create', @nico, N'{"seed":"2026-12-10-data-catalog-seed-TEST.sql","view":"dbo.vw_dashboard_my_requests"}');

-- Validation ---------------------------------------------------------------------------------------
DECLARE @grants INT = (SELECT COUNT(*) FROM dbo.subprocess_user_company WHERE id_subprocess = @sub);
DECLARE @f1 INT = (SELECT COUNT(*) FROM dbo.data_catalog_field WHERE id_data_source = @srcRequests);
DECLARE @r1 INT = (SELECT COUNT(*) FROM dbo.data_catalog_row_rule WHERE id_data_source = @srcRequests);
DECLARE @f2 INT = (SELECT COUNT(*) FROM dbo.data_catalog_field WHERE id_data_source = @srcHistory);
DECLARE @r2 INT = (SELECT COUNT(*) FROM dbo.data_catalog_row_rule WHERE id_data_source = @srcHistory);
DECLARE @a2 INT = (SELECT COUNT(*) FROM dbo.data_source_access WHERE id_data_source = @srcHistory);
IF @grants <> 1 OR @f1 <> 17 OR @r1 <> 4 OR @f2 <> 17 OR @r2 <> 3 OR @a2 <> 1
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53214, N'Validation failed: unexpected counts. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT @sub AS id_subprocess, @grants AS admin_grants, @srcRequests AS my_requests_id, @f1 AS my_requests_fields, @r1 AS my_requests_rules,
       @srcHistory AS requests_history_id, @f2 AS history_fields, @r2 AS history_rules;
