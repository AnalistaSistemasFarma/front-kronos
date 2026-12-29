/*
  MANUAL STEP (TESTING), database KRONOSDB_PRUEBAS.
  Catalog source assigned_tasks (label shown to users: Tareas asignadas): one row per task of a general request.
  Requested in SynerLink production conversation 1, message 61966 (2026-12-23).

  WHO SEES WHAT (two OR-ed user_column rules, always checked with the person who opens the page):
    assignee       assignee_id = the viewer: every person sees ONLY the tasks assigned to them.
    administrator  administrator_ids (list) contains the viewer: active users with the role admin see every task.
    Access: any user with the menu "Mis tableros" (one access row without criteria); the row rules decide the rows.
    Block param role: "assignee" keeps only the own tasks, also for an administrator.

  TIMES (elapsed calendar days, Bogota wall clock, 2 decimals)
    assigned_at      the table has no creation date for a task, so it is rebuilt from facts:
                     a sequential task starts when the last previous step was resolved (the app creates it at
                     that moment); any other task starts with its request. It is never earlier than the
                     creation of the newest request that already existed when the task row was inserted
                     (ids are consecutive), which covers tasks added later.
    open_days        assigned_at -> now, only while the task and its request are open.
    resolution_days  assigned_at -> date_resolution, only for resolved tasks. NULL without a closing date
                     or when the dates contradict each other: never negative, never estimated.
    started_at       information only: normal tasks store it in UTC (converted here), authorizations and SAP tasks
                     in local time. Most starts are stamped when the task is closed, so no measure uses it.
    A reassigned task keeps its first date: the time is that of the task, not of its last assignee.

  Drafts and the company PRUEBAS are excluded. No description, resolution, notes, form values, e-mails or
  identification numbers. Idempotent, no code deploy needed.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK + THROW.
  Rollback: 2026-12-23-data-catalog-assigned-tasks-rollback.sql
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 53601, N'Unexpected database.', 1;
IF OBJECT_ID(N'dbo.data_catalog_source', N'U') IS NULL THROW 53602, N'The data catalog is not installed.', 1;
DECLARE @owner NVARCHAR(255) = (SELECT TOP 1 c.updated_by FROM dbo.data_catalog_source c INNER JOIN dbo.data_source s ON s.id_data_source = c.id_data_source
                                 INNER JOIN dbo.[user] u ON u.id = c.updated_by WHERE s.source_key = N'general_requests');
IF @owner IS NULL THROW 53603, N'Owner user not found (updated_by of the source general_requests).', 1;

DECLARE @fields TABLE (column_name NVARCHAR(128), field_key NVARCHAR(32), label NVARCHAR(80), kind NVARCHAR(12), data_type NVARCHAR(12),
  allowed_aggs NVARCHAR(60) NULL, default_agg NVARCHAR(10) NULL, is_filterable BIT, is_groupable BIT, is_list BIT, hierarchies NVARCHAR(200) NULL, format NVARCHAR(12), sort_order INT);
INSERT INTO @fields VALUES
  (N'request_id',         N'request_number',     N'N.º de solicitud',           N'dimension', N'number', NULL, NULL, 0, 0, 1, NULL,                    N'text',   10),
  (N'company',            N'company',            N'Empresa',                    N'dimension', N'text',   NULL, NULL, 1, 1, 1, N'process:1',            N'text',   20),
  (N'category',           N'category',           N'Categoría',                  N'dimension', N'text',   NULL, NULL, 1, 1, 0, N'process:2',            N'text',   30),
  (N'process',            N'process',            N'Proceso',                    N'dimension', N'text',   NULL, NULL, 1, 1, 1, N'process:3,assignee:2', N'text',   40),
  (N'task',               N'task',               N'Tarea',                      N'dimension', N'text',   NULL, NULL, 1, 1, 1, N'process:4,assignee:3', N'text',   50),
  (N'assignee',           N'assignee',           N'Asignado a',                 N'dimension', N'text',   NULL, NULL, 1, 1, 1, N'assignee:1',           N'text',   60),
  (N'executor',           N'executor',           N'Ejecutor final',             N'dimension', N'text',   NULL, NULL, 1, 1, 0, NULL,                    N'text',   70),
  (N'task_status',        N'task_status',        N'Estado de la tarea',         N'dimension', N'text',   NULL, NULL, 1, 1, 1, NULL,                    N'text',   80),
  (N'request_status',     N'request_status',     N'Estado de la solicitud',     N'dimension', N'text',   NULL, NULL, 1, 1, 0, NULL,                    N'text',   90),
  (N'is_open',            N'is_open',            N'Pendiente',                  N'dimension', N'bool',   NULL, NULL, 1, 1, 0, NULL,                    N'text',  100),
  (N'request_created_at', N'request_created_at', N'Creación de la solicitud',   N'dimension', N'date',   NULL, NULL, 0, 0, 1, NULL,                    N'date',  110),
  (N'assigned_at',        N'assigned_at',        N'Asignación de la tarea',     N'dimension', N'date',   NULL, NULL, 0, 0, 1, NULL,                    N'date',  120),
  (N'started_at',         N'started_at',         N'Inicio registrado',          N'dimension', N'date',   NULL, NULL, 0, 0, 0, NULL,                    N'date',  130),
  (N'resolved_at',        N'resolved_at',        N'Resolución de la tarea',     N'dimension', N'date',   NULL, NULL, 0, 1, 1, NULL,                    N'date',  140),
  (N'request_label',      N'request',            N'Solicitud',                  N'dimension', N'text',   NULL, NULL, 0, 1, 0, N'process:5,assignee:4', N'text',  150),
  (N'task_id',            N'tasks',              N'Tareas',                     N'measure',   N'number', N'count', N'count', 0, 0, 0, NULL,              N'count', 160),
  (N'request_id',         N'requests',           N'Solicitudes',                N'measure',   N'number', N'count', N'count', 0, 0, 0, NULL,              N'count', 170),
  (N'open_days',          N'open_days',          N'Días pendiente',             N'measure',   N'number', N'avg,median,min,max,count', N'avg', 0, 0, 1, NULL, N'number', 180),
  (N'resolution_days',    N'resolution_days',    N'Días para resolver',         N'measure',   N'number', N'avg,median,min,max,count', N'avg', 0, 0, 1, NULL, N'number', 190);

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.vw_dashboard_assigned_tasks', N'V') IS NULL
  EXEC (N'CREATE VIEW dbo.vw_dashboard_assigned_tasks AS SELECT 1 AS placeholder');
EXEC (N'ALTER VIEW dbo.vw_dashboard_assigned_tasks AS
WITH administrators AS (
  SELECT N'';'' + (SELECT u.id + N'';'' FROM dbo.[user] u
                  WHERE LOWER(LTRIM(RTRIM(u.role))) = N''admin'' AND u.isActive = 1
                  ORDER BY u.id FOR XML PATH('''')) AS ids
), task_base AS (
  SELECT t.id, t.id_request_general, t.id_task, t.id_status, t.id_assigned, t.id_executor_final,
         t.start_date, t.date_resolution,
         rg.created_at AS request_created_at, rg.status_req, rg.id_company, rg.subject_request,
         tp.task, tp.id_process_category, tp.is_sequential, tp.is_authorization, tp.task_kind,
         ISNULL(tp.display_order, 0) AS display_order,
         MAX(rg.created_at) OVER (ORDER BY t.id ROWS UNBOUNDED PRECEDING) AS id_floor
    FROM dbo.task_request_general t
    INNER JOIN dbo.requests_general rg ON rg.id = t.id_request_general
    LEFT JOIN dbo.task_process_category tp ON tp.id = t.id_task
), previous_step AS (
  SELECT t.id, MAX(p.date_resolution) AS resolved_at
    FROM task_base t
    INNER JOIN dbo.task_request_general p ON p.id_request_general = t.id_request_general AND p.id < t.id AND p.id_status = 2
    INNER JOIN dbo.task_process_category pp ON pp.id = p.id_task
   WHERE t.is_sequential = 1
     AND (ISNULL(pp.display_order, 0) < t.display_order OR (ISNULL(pp.display_order, 0) = t.display_order AND pp.id < t.id_task))
     AND (t.date_resolution IS NULL OR p.date_resolution <= t.date_resolution)
   GROUP BY t.id
), task_times AS (
  SELECT b.*,
         CASE WHEN b.id_floor > x.expected_at THEN b.id_floor ELSE x.expected_at END AS assigned_at,
         CASE WHEN b.is_authorization = 1 OR b.task_kind <> N''normal'' THEN b.start_date
              ELSE DATEADD(hour, -5, b.start_date) END AS local_start
    FROM task_base b
    LEFT JOIN previous_step s ON s.id = b.id
    CROSS APPLY (SELECT ISNULL(s.resolved_at, b.request_created_at) AS expected_at) x
)
SELECT
  t.id AS task_id,
  t.id_request_general AS request_id,
  N''#'' + CAST(t.id_request_general AS NVARCHAR(12)) + N'' '' + LEFT(ISNULL(LTRIM(RTRIM(t.subject_request)), N''''), 60) AS request_label,
  t.id_company,
  LTRIM(RTRIM(c.company)) AS company,
  ISNULL(NULLIF(LTRIM(RTRIM(REPLACE(REPLACE(cr.category, CHAR(13), ''''), CHAR(10), ''''))), N''''), N''Sin categoría'') AS category,
  ISNULL(NULLIF(LTRIM(RTRIM(pc.process)), N''''), N''Sin proceso'') AS process,
  ISNULL(NULLIF(LTRIM(RTRIM(t.task)), N''''), N''Sin nombre'') AS task,
  t.id_assigned AS assignee_id,
  a.ids AS administrator_ids,
  ISNULL(NULLIF(LTRIM(RTRIM(ua.name)), N''''), N''Sin asignar'') AS assignee,
  ISNULL(NULLIF(LTRIM(RTRIM(ue.name)), N''''), N''Sin registro'') AS executor,
  ISNULL(LTRIM(RTRIM(ts.status)), N''Sin estado'') AS task_status,
  ISNULL(LTRIM(RTRIM(rs.status)), N''Sin estado'') AS request_status,
  o.is_open,
  t.request_created_at,
  t.assigned_at,
  CASE WHEN t.local_start >= DATEADD(minute, -5, t.assigned_at)
        AND t.local_start <= DATEADD(minute, 5, ISNULL(t.date_resolution, GETDATE())) THEN t.local_start END AS started_at,
  CASE WHEN t.id_status = 2 THEN t.date_resolution END AS resolved_at,
  CASE WHEN o.is_open = 1 AND t.assigned_at <= GETDATE()
       THEN CAST(ROUND(DATEDIFF(minute, t.assigned_at, GETDATE()) / 1440.0, 2) AS FLOAT) END AS open_days,
  CASE WHEN t.id_status = 2 AND t.date_resolution >= t.assigned_at
       THEN CAST(ROUND(DATEDIFF(minute, t.assigned_at, t.date_resolution) / 1440.0, 2) AS FLOAT) END AS resolution_days
FROM task_times t
CROSS JOIN administrators a
INNER JOIN dbo.company c ON c.id_company = t.id_company
LEFT JOIN dbo.process_category pc ON pc.id = t.id_process_category
LEFT JOIN dbo.category_request cr ON cr.id = pc.id_category_request
LEFT JOIN dbo.[user] ua ON ua.id = t.id_assigned
LEFT JOIN dbo.[user] ue ON ue.id = t.id_executor_final
LEFT JOIN dbo.status_case ts ON ts.id_status_case = t.id_status
LEFT JOIN dbo.status_case rs ON rs.id_status_case = t.status_req
CROSS APPLY (SELECT CASE WHEN ISNULL(t.id_status, 0) IN (2, 3) OR t.status_req IN (2, 3) THEN 0 ELSE 1 END AS is_open) o
WHERE ISNULL(t.status_req, 0) <> 6
  AND LTRIM(RTRIM(c.company)) <> N''PRUEBAS''');

IF DATABASE_PRINCIPAL_ID(N'kronos_views_ro') IS NOT NULL
  EXEC (N'GRANT SELECT ON dbo.vw_dashboard_assigned_tasks TO kronos_views_ro');

DECLARE @src INT = (SELECT id_data_source FROM dbo.data_source WHERE source_key = N'assigned_tasks');
IF @src IS NULL
BEGIN
  INSERT INTO dbo.data_source (source_key, label, description, owner_area, company_scope, id_company, allowed_columns, excluded_columns, row_filter, max_rows, active)
  VALUES (N'assigned_tasks', N'Tareas asignadas', N'Tareas de las solicitudes generales de SynerLink, pendientes y terminadas. Cada persona ve solo las tareas asignadas a ella; los administradores ven todas y pueden filtrar por persona. Una fila por tarea, con empresa, categoría, proceso, estado, fechas y días. Los días se cuentan desde la asignación: cierre del paso anterior o creación de la solicitud. El rango de fechas usa la fecha de asignación. No incluye borradores ni la descripción de la solicitud.', N'Tecnología', N'viewer', NULL, N'', NULL, N'catalog', 500, 1);
  SET @src = SCOPE_IDENTITY();
END;
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_source WHERE id_data_source = @src)
  INSERT INTO dbo.data_catalog_source (id_data_source, origin_type, origin_connection, origin_object, date_column, max_lookback_months, max_facts, summary_label, override_code, version, updated_by)
  VALUES (@src, N'sql_view', N'kronos', N'dbo.vw_dashboard_assigned_tasks', N'assigned_at', 36, 50000, N'Tareas', 0, 1, @owner);
INSERT INTO dbo.data_catalog_field (id_data_source, column_name, derivation, field_key, label, kind, data_type, allowed_aggs, default_agg, sensitivity, is_filterable, is_groupable, is_list, hierarchies, format, sort_order)
SELECT @src, f.column_name, NULL, f.field_key, f.label, f.kind, f.data_type, f.allowed_aggs, f.default_agg, N'normal', f.is_filterable, f.is_groupable, f.is_list, f.hierarchies, f.format, f.sort_order
  FROM @fields f WHERE NOT EXISTS (SELECT 1 FROM dbo.data_catalog_field x WHERE x.id_data_source = @src AND x.field_key = f.field_key);
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_row_rule WHERE id_data_source = @src)
  INSERT INTO dbo.data_catalog_row_rule (id_data_source, rule_type, rule_key, column_name, mapping, note, created_by)
  VALUES (@src, N'user_column', N'assignee',      N'assignee_id',       NULL,             N'The task is assigned to the viewer', @owner),
         (@src, N'user_column', N'administrator', N'administrator_ids', N'{"list":true}', N'The viewer is an active user with the role admin: every task', @owner);
IF NOT EXISTS (SELECT 1 FROM dbo.data_source_access WHERE id_data_source = @src)
  INSERT INTO dbo.data_source_access (id_data_source, note, created_by)
  VALUES (@src, N'Any user with Mis tableros; the row rules limit the rows (SynerLink production conversation 1, message 61966)', @owner);
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_change_log WHERE source_key = N'assigned_tasks' AND entity = N'source' AND action = N'create' AND id_data_source = @src)
  INSERT INTO dbo.data_catalog_change_log (id_data_source, source_key, entity, action, changed_by, detail)
  VALUES (@src, N'assigned_tasks', N'source', N'create', @owner, N'{"script":"2026-12-23-data-catalog-assigned-tasks","view":"dbo.vw_dashboard_assigned_tasks"}');

DECLARE @expected INT = (SELECT COUNT(*) FROM dbo.task_request_general t INNER JOIN dbo.requests_general rg ON rg.id = t.id_request_general
                           INNER JOIN dbo.company c ON c.id_company = rg.id_company
                          WHERE ISNULL(rg.status_req, 0) <> 6 AND LTRIM(RTRIM(c.company)) <> N'PRUEBAS');
DECLARE @admins INT = (SELECT COUNT(*) FROM dbo.[user] WHERE LOWER(LTRIM(RTRIM(role))) = N'admin' AND isActive = 1);
DECLARE @rows INT, @distinct INT, @negative INT, @listed INT;
EXEC sp_executesql N'SELECT @r = COUNT(*), @d = COUNT(DISTINCT task_id), @n = SUM(CASE WHEN open_days < 0 OR resolution_days < 0 THEN 1 ELSE 0 END),
       @a = MAX(LEN(administrator_ids) - LEN(REPLACE(administrator_ids, N'';'', N''''))) - 1 FROM dbo.vw_dashboard_assigned_tasks',
  N'@r INT OUTPUT, @d INT OUTPUT, @n INT OUTPUT, @a INT OUTPUT', @r = @rows OUTPUT, @d = @distinct OUTPUT, @n = @negative OUTPUT, @a = @listed OUTPUT;
DECLARE @f INT = (SELECT COUNT(*) FROM dbo.data_catalog_field WHERE id_data_source = @src);
DECLARE @r INT = (SELECT COUNT(*) FROM dbo.data_catalog_row_rule WHERE id_data_source = @src);
DECLARE @rUser INT = (SELECT COUNT(*) FROM dbo.data_catalog_row_rule WHERE id_data_source = @src AND rule_type = N'user_column'
                        AND ((rule_key = N'assignee' AND column_name = N'assignee_id' AND mapping IS NULL) OR (rule_key = N'administrator' AND column_name = N'administrator_ids' AND mapping = N'{"list":true}')));
DECLARE @a INT = (SELECT COUNT(*) FROM dbo.data_source_access WHERE id_data_source = @src AND can_view_sensitive = 0);
-- A task created between both counts may add a few rows: the difference must be small, duplicates never.
IF @f <> 19 OR @r <> 2 OR @rUser <> 2 OR @a <> 1 OR @rows <> @distinct OR ABS(@rows - @expected) > 5 OR @negative <> 0 OR @listed <> @admins
BEGIN ROLLBACK TRANSACTION; THROW 53604, N'Validation failed: unexpected counts. Nothing was changed.', 1; END;
COMMIT TRANSACTION;
SELECT @src AS id_data_source, @f AS fields, @r AS row_rules, @a AS access_rules, @rows AS view_rows, @expected AS expected_rows, @admins AS administrators, @@TRANCOUNT AS open_transactions;
