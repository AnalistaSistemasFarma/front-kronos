/*
  MANUAL STEP (TEST), database KRONOSDB_PRUEBAS.
  Catalog source general_requests (label shown to users: Solicitudes generales): every general
  request of every company, for administrators only.
  Requested in SynerLink production conversation 1, message 61473 (2026-12-23).

  WHAT IT DOES (idempotent, no code deploy needed):
    1. View dbo.vw_dashboard_general_requests: ONE ROW PER REQUEST. No description, resolution, notes,
       form values, e-mails or identification numbers. Drafts and the company PRUEBAS are excluded.
       created_at and closed_at are Bogota wall clock, like the source table. The SLA inputs are the
       same as vw_dashboard_my_requests: the app computes the SLA with the clock of the inbox
       (open requests only: a closed request shows no SLA, never a paused one).
    2. data_source + data_catalog_source (origin sql_view, connection kronos, date created_at, 36 months).
    3. 17 fields. 4. Row rule all: every company (the access rule limits WHO reads it).
    5. Access: ONLY users with the role admin. 6. Change-log row.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK + THROW.
  Rollback: 2026-12-23-data-catalog-general-requests-rollback.sql
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 53501, N'Unexpected database.', 1;
IF OBJECT_ID(N'dbo.data_catalog_source', N'U') IS NULL THROW 53502, N'The data catalog is not installed.', 1;
DECLARE @owner NVARCHAR(255) = (SELECT TOP 1 id FROM dbo.[user] WHERE LOWER(email) = N'nicolas.rivera@gsslatam.com');
IF @owner IS NULL THROW 53503, N'Owner user not found.', 1;

DECLARE @fields TABLE (column_name NVARCHAR(128) NULL, derivation NVARCHAR(40) NULL, field_key NVARCHAR(32), label NVARCHAR(80), kind NVARCHAR(12), data_type NVARCHAR(12),
  allowed_aggs NVARCHAR(60) NULL, default_agg NVARCHAR(10) NULL, is_filterable BIT, is_groupable BIT, is_list BIT, hierarchies NVARCHAR(200) NULL, format NVARCHAR(12), sort_order INT);
INSERT INTO @fields VALUES
  (N'request_id',      NULL, N'id',              N'N.º',                 N'dimension', N'number', NULL, NULL, 0, 0, 1, NULL,                 N'text',   10),
  (N'created_at',      NULL, N'created_at',      N'Fecha de creación',   N'dimension', N'date',   NULL, NULL, 0, 0, 1, NULL,                 N'date',   20),
  (N'company',         NULL, N'company',         N'Empresa',             N'dimension', N'text',   NULL, NULL, 1, 1, 1, N'process:1',         N'text',   30),
  (N'category',        NULL, N'category',        N'Categoría',           N'dimension', N'text',   NULL, NULL, 1, 1, 1, N'process:2',         N'text',   40),
  (N'process',         NULL, N'process',         N'Proceso',             N'dimension', N'text',   NULL, NULL, 1, 1, 1, N'process:3,sla:2',   N'text',   50),
  (N'subject',         NULL, N'subject',         N'Asunto',              N'dimension', N'text',   NULL, NULL, 0, 0, 1, NULL,                 N'text',   60),
  (N'requester',       NULL, N'requester',       N'Solicitante',         N'dimension', N'text',   NULL, NULL, 1, 1, 1, NULL,                 N'text',   70),
  (N'responsible',     NULL, N'responsible',     N'Responsable',         N'dimension', N'text',   NULL, NULL, 1, 1, 1, NULL,                 N'text',   80),
  (N'status',          NULL, N'status',          N'Estado',              N'dimension', N'text',   NULL, NULL, 1, 1, 1, N'process:4',         N'text',   90),
  (N'is_open',         NULL, N'is_open',         N'Abierta',             N'dimension', N'bool',   NULL, NULL, 1, 1, 0, NULL,                 N'text',  100),
  (N'closed_at',       NULL, N'closed_at',       N'Fecha de cierre',     N'dimension', N'date',   NULL, NULL, 0, 1, 1, NULL,                 N'date',  110),
  (N'age_days',        NULL, N'age_days',        N'Días abierta',        N'measure',   N'number', N'avg,median,min,max', N'avg', 0, 0, 1, NULL, N'number', 120),
  (N'resolution_days', NULL, N'resolution_days', N'Días de resolución',  N'measure',   N'number', N'avg,median,min,max', N'avg', 0, 0, 1, NULL, N'number', 130),
  (NULL, N'request_sla_status',  N'sla_status',  N'ANS (abiertas)',      N'dimension', N'text',   NULL, NULL, 1, 1, 0, N'sla:1',             N'text',  140),
  (NULL, N'request_days_to_due', N'days_to_due', N'Días para vencer',    N'measure',   N'number', N'min,avg,max', N'min', 0, 0, 0, NULL,        N'number',150),
  (N'request_label',   NULL, N'request',         N'Solicitud',           N'dimension', N'text',   NULL, NULL, 0, 1, 0, N'process:5,sla:3',   N'text',  160),
  (N'request_id',      NULL, N'requests',        N'Solicitudes',         N'measure',   N'number', N'count', N'count', 0, 0, 0, NULL,            N'count', 115);

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.vw_dashboard_general_requests', N'V') IS NULL
  EXEC (N'CREATE VIEW dbo.vw_dashboard_general_requests AS SELECT 1 AS placeholder');
EXEC (N'ALTER VIEW dbo.vw_dashboard_general_requests AS
WITH first_process AS (
  SELECT id_request_general, id_process_category,
         ROW_NUMBER() OVER (PARTITION BY id_request_general ORDER BY id) AS rn
    FROM dbo.process_category_request_general
), process_info AS (
  SELECT pc.id, pc.sla_value, pc.sla_unit, pc.sla_warn_pct,
         LTRIM(RTRIM(pc.process)) AS process,
         LTRIM(RTRIM(REPLACE(REPLACE(cr.category, CHAR(13), ''''), CHAR(10), ''''))) AS category,
         STUFF((SELECT N'', '' + LTRIM(RTRIM(pu.name))
                  FROM dbo.user_process_category_request_general up
                  INNER JOIN dbo.[user] pu ON pu.id = up.id_user
                 WHERE up.id_process_category = pc.id
                 GROUP BY pu.name ORDER BY pu.name
                 FOR XML PATH(''''), TYPE).value(''.'', ''NVARCHAR(MAX)''), 1, 2, N'''') AS responsible
    FROM dbo.process_category pc
    LEFT JOIN dbo.category_request cr ON cr.id = pc.id_category_request
), pauses AS (
  SELECT ids.id_request_general,
         (SELECT sp.paused_at, sp.resumed_at FROM dbo.request_sla_pause sp
           WHERE sp.id_request_general = ids.id_request_general FOR JSON PATH) AS sla_pauses
    FROM (SELECT DISTINCT id_request_general FROM dbo.request_sla_pause) ids
)
SELECT
  rg.id AS request_id,
  LTRIM(RTRIM(rg.subject_request)) AS subject,
  N''#'' + CAST(rg.id AS NVARCHAR(12)) + N'' '' + LEFT(ISNULL(LTRIM(RTRIM(rg.subject_request)), N''''), 60) AS request_label,
  rg.id_company,
  LTRIM(RTRIM(c.company)) AS company,
  ISNULL(NULLIF(pi.category, N''''), N''Sin categoría'') AS category,
  ISNULL(NULLIF(pi.process, N''''), N''Sin proceso'') AS process,
  ISNULL(LTRIM(RTRIM(ru.name)), N''Sin solicitante'') AS requester,
  ISNULL(NULLIF(pi.responsible, N''''), N''Sin responsable'') AS responsible,
  rg.status_req,
  ISNULL(LTRIM(RTRIM(sc.status)), N''Sin estado'') AS status,
  CAST(CASE WHEN rg.status_req IN (2, 3) THEN 0 ELSE 1 END AS INT) AS is_open,
  rg.created_at,
  CASE WHEN rg.status_req IN (2, 3) THEN rg.date_resolution END AS closed_at,
  CASE WHEN rg.status_req IN (2, 3) THEN NULL ELSE DATEDIFF(day, rg.created_at, GETDATE()) END AS age_days,
  CASE WHEN rg.status_req = 2 AND rg.date_resolution >= rg.created_at THEN DATEDIFF(day, rg.created_at, rg.date_resolution) END AS resolution_days,
  CASE WHEN rg.status_req IN (2, 3) THEN NULL ELSE COALESCE(rg.sla_value, pi.sla_value) END AS sla_value,
  CASE WHEN rg.sla_value IS NOT NULL THEN rg.sla_unit ELSE pi.sla_unit END AS sla_unit,
  pi.sla_warn_pct,
  pa.sla_pauses
FROM dbo.requests_general rg
INNER JOIN dbo.company c ON c.id_company = rg.id_company
LEFT JOIN dbo.status_case sc ON sc.id_status_case = rg.status_req
LEFT JOIN dbo.[user] ru ON ru.id = rg.id_requester
LEFT JOIN first_process fp ON fp.id_request_general = rg.id AND fp.rn = 1
LEFT JOIN process_info pi ON pi.id = fp.id_process_category
LEFT JOIN pauses pa ON pa.id_request_general = rg.id
WHERE ISNULL(rg.status_req, 0) <> 6
  AND LTRIM(RTRIM(c.company)) <> N''PRUEBAS''');

IF DATABASE_PRINCIPAL_ID(N'kronos_views_ro') IS NOT NULL
  EXEC (N'GRANT SELECT ON dbo.vw_dashboard_general_requests TO kronos_views_ro');

DECLARE @src INT = (SELECT id_data_source FROM dbo.data_source WHERE source_key = N'general_requests');
IF @src IS NULL
BEGIN
  INSERT INTO dbo.data_source (source_key, label, description, owner_area, company_scope, id_company, allowed_columns, excluded_columns, row_filter, max_rows, active)
  VALUES (N'general_requests', N'Solicitudes generales', N'Todas las solicitudes generales de SynerLink, de todas las empresas, abiertas y cerradas. Solo para administradores. Una fila por solicitud, con empresa, categoría, proceso, solicitante, responsable, estado, fechas, días y ANS. No incluye borradores ni la descripción de la solicitud. El rango de fechas usa la fecha de creación.', N'Tecnología', N'viewer', NULL, N'', NULL, N'catalog', 500, 1);
  SET @src = SCOPE_IDENTITY();
END;
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_source WHERE id_data_source = @src)
  INSERT INTO dbo.data_catalog_source (id_data_source, origin_type, origin_connection, origin_object, date_column, max_lookback_months, max_facts, summary_label, override_code, version, updated_by)
  VALUES (@src, N'sql_view', N'kronos', N'dbo.vw_dashboard_general_requests', N'created_at', 36, 50000, N'Solicitudes', 0, 1, @owner);
INSERT INTO dbo.data_catalog_field (id_data_source, column_name, derivation, field_key, label, kind, data_type, allowed_aggs, default_agg, sensitivity, is_filterable, is_groupable, is_list, hierarchies, format, sort_order)
SELECT @src, f.column_name, f.derivation, f.field_key, f.label, f.kind, f.data_type, f.allowed_aggs, f.default_agg, N'normal', f.is_filterable, f.is_groupable, f.is_list, f.hierarchies, f.format, f.sort_order
  FROM @fields f WHERE NOT EXISTS (SELECT 1 FROM dbo.data_catalog_field x WHERE x.id_data_source = @src AND x.field_key = f.field_key);
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_row_rule WHERE id_data_source = @src)
  INSERT INTO dbo.data_catalog_row_rule (id_data_source, rule_type, rule_key, column_name, mapping, note, created_by)
  VALUES (@src, N'all', NULL, NULL, NULL, N'Every company: only administrators may use this source', @owner);
IF NOT EXISTS (SELECT 1 FROM dbo.data_source_access WHERE id_data_source = @src)
  INSERT INTO dbo.data_source_access (id_data_source, user_role, note, created_by)
  VALUES (@src, N'admin', N'Only the role admin (SynerLink production conversation 1, message 61473)', @owner);
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_change_log WHERE source_key = N'general_requests' AND entity = N'source' AND action = N'create')
  INSERT INTO dbo.data_catalog_change_log (id_data_source, source_key, entity, action, changed_by, detail)
  VALUES (@src, N'general_requests', N'source', N'create', @owner, N'{"script":"2026-12-23-data-catalog-general-requests","view":"dbo.vw_dashboard_general_requests"}');

DECLARE @expected INT = (SELECT COUNT(*) FROM dbo.requests_general rg INNER JOIN dbo.company c ON c.id_company = rg.id_company
                          WHERE ISNULL(rg.status_req, 0) <> 6 AND LTRIM(RTRIM(c.company)) <> N'PRUEBAS');
DECLARE @rows INT, @distinct INT;
EXEC sp_executesql N'SELECT @r = COUNT(*), @d = COUNT(DISTINCT request_id) FROM dbo.vw_dashboard_general_requests', N'@r INT OUTPUT, @d INT OUTPUT', @r = @rows OUTPUT, @d = @distinct OUTPUT;
DECLARE @f INT = (SELECT COUNT(*) FROM dbo.data_catalog_field WHERE id_data_source = @src);
DECLARE @r INT = (SELECT COUNT(*) FROM dbo.data_catalog_row_rule WHERE id_data_source = @src AND rule_type = N'all');
DECLARE @a INT = (SELECT COUNT(*) FROM dbo.data_source_access WHERE id_data_source = @src);
DECLARE @aAdmin INT = (SELECT COUNT(*) FROM dbo.data_source_access WHERE id_data_source = @src AND user_role = N'admin' AND can_view_sensitive = 0);
-- A request created between both counts may add a few rows: the difference must be small, duplicates never.
IF @f <> 17 OR @r <> 1 OR @a <> 1 OR @aAdmin <> 1 OR @rows <> @distinct OR ABS(@rows - @expected) > 3
BEGIN ROLLBACK TRANSACTION; THROW 53504, N'Validation failed: unexpected counts. Nothing was changed.', 1; END;
COMMIT TRANSACTION;
SELECT @src AS id_data_source, @f AS fields, @a AS access_rules, @rows AS view_rows, @expected AS expected_rows;
