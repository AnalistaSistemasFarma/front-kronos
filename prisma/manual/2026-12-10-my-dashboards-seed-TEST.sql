/*
  SEED (TEST ONLY) — "Mis tableros" pilot. 2026-12-10. DATABASE: KRONOSDB_PRUEBAS.
  Authorized by Nicolás Rivera, SynerLink conversation 6, messages 1698–1712. Run AFTER 2026-12-10-my-dashboards-TEST.sql.

  WHAT IT DOES (idempotent, additive):
    1. Data source catalog: my_requests (any user with the menu; rows scoped to the viewer) and
       olp_sales_summary (company ONELATAMPHARMA only; department COMERCIAL of OLP + pilot users).
    2. Subprocess "Mis tableros" (/process/my-dashboards) under the "Dashboards" process, granted ONLY to
       Nicolás Rivera (GSS) and Neider Navarrete (ONELATAMPHARMA).
    3. GSS workflow "Solicitud para compartir tablero" (category tecnologia) with one review task for
       Nicolás Rivera (Tecnología). On approval the admin action in "Mis tableros" activates the access rows.
    4. Sample private page "Mis solicitudes abiertas" owned by Nicolás Rivera, bound to my_requests.
    5. api_permission codes dashboard_sources_list (consulta) and dashboard_save (escritura) for the kronos MCP.
       NOT granted to any API client.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53121, N'Unexpected database: this seed is only for KRONOSDB_PRUEBAS.', 1;
IF OBJECT_ID(N'dbo.data_source', N'U') IS NULL OR OBJECT_ID(N'dbo.generated_page', N'U') IS NULL
  THROW 53122, N'Run 2026-12-10-my-dashboards-TEST.sql first.', 1;

DECLARE @nico NVARCHAR(255) = (SELECT TOP 1 id FROM dbo.[user] WHERE LOWER(LTRIM(RTRIM(email))) = N'nicolas.rivera@gsslatam.com');
DECLARE @neider NVARCHAR(255) = (SELECT TOP 1 id FROM dbo.[user] WHERE LOWER(LTRIM(RTRIM(email))) = N'neider.navarrete@onelatampharma.com');
DECLARE @gss INT = (SELECT TOP 1 id_company FROM dbo.company WHERE LTRIM(RTRIM(company)) = N'GSS');
DECLARE @olp INT = (SELECT TOP 1 id_company FROM dbo.company WHERE LTRIM(RTRIM(company)) = N'ONELATAMPHARMA');
DECLARE @dashProcess INT = (SELECT TOP 1 id_process FROM dbo.process WHERE LTRIM(RTRIM(process)) = N'Dashboards' ORDER BY id_process);
DECLARE @commercial INT = (SELECT TOP 1 id_department FROM dbo.department WHERE LTRIM(RTRIM(department)) = N'COMERCIAL');
DECLARE @techCategory INT = (SELECT TOP 1 cr.id FROM dbo.category_request cr
                               JOIN dbo.company_category_request ccr ON ccr.id_category_request = cr.id
                              WHERE ccr.id_company = @gss AND LOWER(LTRIM(RTRIM(cr.category))) = N'tecnologia' ORDER BY cr.id);
IF @nico IS NULL OR @gss IS NULL OR @olp IS NULL OR @dashProcess IS NULL OR @techCategory IS NULL
  THROW 53123, N'Missing Nicolás Rivera, GSS, ONELATAMPHARMA, the Dashboards process or the GSS tecnologia category.', 1;

DECLARE @url NVARCHAR(255) = N'/process/my-dashboards';
DECLARE @shareProcessName VARCHAR(255) = 'Solicitud para compartir tablero';
DECLARE @spec NVARCHAR(MAX) = CONCAT(
  N'root = Stack([kpis, chart, table])', NCHAR(10),
  N'kpis = Stack([open, mine], "row")', NCHAR(10),
  N'open = SourceStat("my_requests", {view: "list", role: "any"}, "Solicitudes abiertas", "como solicitante o responsable")', NCHAR(10),
  N'mine = SourceStat("my_requests", {view: "list", role: "requester"}, "Radicadas por mí", "abiertas")', NCHAR(10),
  N'chart = SourceChart("my_requests", {view: "by_process"}, "bar", "Abiertas por proceso")', NCHAR(10),
  N'table = SourceTable("my_requests", {view: "list"}, "Detalle de solicitudes abiertas")');
-- SHA-256 of the UTF-8 text, as computed by lib/my-dashboards/store.ts.
DECLARE @specHash CHAR(64) = 'd4bcae777122f85bd5568d9c3ddd25483e63c5223433e63b554c52313fdcbed6';

BEGIN TRANSACTION;

-- 1. Data source catalog -------------------------------------------------------------------
IF NOT EXISTS (SELECT 1 FROM dbo.data_source WHERE source_key = N'my_requests')
  INSERT INTO dbo.data_source (source_key, label, description, owner_area, company_scope, id_company, allowed_columns, excluded_columns, row_filter, max_rows)
  VALUES (N'my_requests', N'Mis solicitudes abiertas',
          N'Solicitudes de SynerLink abiertas donde quien ve la página es solicitante o responsable del proceso, en sus empresas.',
          N'Tecnología', N'viewer', NULL,
          N'id,subject,process,responsible,company,status,created_at,age_days,group,month,count',
          N'description,resolution,form values,attachments',
          N'requester_or_responsible', 200);

IF NOT EXISTS (SELECT 1 FROM dbo.data_source WHERE source_key = N'olp_sales_summary')
  INSERT INTO dbo.data_source (source_key, label, description, owner_area, company_scope, id_company, allowed_columns, excluded_columns, row_filter, max_rows)
  VALUES (N'olp_sales_summary', N'Ventas OLP (resumen)',
          N'Ventas netas de ONE LATAM PHARMA (facturas menos notas crédito, sin IVA) agrupadas por mes, cliente, vendedor o producto. Sin costos ni márgenes.',
          N'Comercial OLP', N'fixed', @olp,
          N'group,net_sales,documents',
          N'cost,gross_profit,margin,purchase_price,stock_price,payroll,personal data',
          N'company_member', 50);

DECLARE @srcRequests INT = (SELECT id_data_source FROM dbo.data_source WHERE source_key = N'my_requests');
DECLARE @srcSales INT = (SELECT id_data_source FROM dbo.data_source WHERE source_key = N'olp_sales_summary');

-- my_requests: one open rule (every user with the menu); the rows are always the viewer's own.
IF NOT EXISTS (SELECT 1 FROM dbo.data_source_access WHERE id_data_source = @srcRequests)
  INSERT INTO dbo.data_source_access (id_data_source, note, created_by)
  VALUES (@srcRequests, N'Cualquier usuario con "Mis tableros": las filas son solo las suyas.', @nico);

-- olp_sales_summary: department COMERCIAL in OLP + pilot users (role matrix pending with Nicolás).
IF @commercial IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.data_source_access WHERE id_data_source = @srcSales AND id_department = @commercial)
  INSERT INTO dbo.data_source_access (id_data_source, id_company, id_department, note, created_by)
  VALUES (@srcSales, @olp, @commercial, N'Departamento COMERCIAL con usuario en OLP.', @nico);
IF NOT EXISTS (SELECT 1 FROM dbo.data_source_access WHERE id_data_source = @srcSales AND id_user = @nico)
  INSERT INTO dbo.data_source_access (id_data_source, id_company, id_user, note, created_by)
  VALUES (@srcSales, @olp, @nico, N'Piloto: Nicolás Rivera.', @nico);
IF @neider IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.data_source_access WHERE id_data_source = @srcSales AND id_user = @neider)
  INSERT INTO dbo.data_source_access (id_data_source, id_company, id_user, note, created_by)
  VALUES (@srcSales, @olp, @neider, N'Piloto: Neider Navarrete.', @nico);

-- 2. Menu subprocess, granted only to the pilot users ----------------------------------------
DECLARE @sub INT = (SELECT TOP 1 id_subprocess FROM dbo.subprocess WHERE subprocess_url = @url ORDER BY id_subprocess);
IF @sub IS NULL
BEGIN
  INSERT INTO dbo.subprocess (subprocess, id_process, subprocess_url) VALUES (N'Mis tableros', @dashProcess, @url);
  SET @sub = SCOPE_IDENTITY();
END

INSERT INTO dbo.subprocess_user_company (id_subprocess, id_company_user)
SELECT @sub, cu.id_company_user
  FROM dbo.company_user cu
 WHERE ((cu.id_user = @nico AND cu.id_company = @gss) OR (cu.id_user = @neider AND cu.id_company = @olp))
   AND NOT EXISTS (SELECT 1 FROM dbo.subprocess_user_company x WHERE x.id_subprocess = @sub AND x.id_company_user = cu.id_company_user);

-- 3. Share workflow in GSS --------------------------------------------------------------------
DECLARE @shareProc INT = (SELECT TOP 1 id FROM dbo.process_category WHERE id_category_request = @techCategory AND process = @shareProcessName ORDER BY id);
IF @shareProc IS NULL
BEGIN
  INSERT INTO dbo.process_category (process, id_category_request, assigned, description, active, id_status, cost_center, is_external)
  VALUES (@shareProcessName, @techCategory, @nico,
          N'Pedido para compartir un tablero de "Mis tableros". Tecnología revisa la definición y los orígenes de datos; al aprobar, las personas ven el tablero con SUS propios datos y permisos.',
          1, 6, NULL, 0);
  SET @shareProc = SCOPE_IDENTITY();
  INSERT INTO dbo.user_process_category_request_general (id_process_category, id_user) VALUES (@shareProc, @nico);
  DECLARE @task INT;
  INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
  VALUES (N'Revisar y aprobar el acceso al tablero', @shareProc, 1, 0, NULL, 1, 0, 0, NULL, NULL, N'normal', 1);
  SET @task = SCOPE_IDENTITY();
  INSERT INTO dbo.user_task_request_general (id_task, id_user) VALUES (@task, @nico);
END

-- 4. Sample page for Nicolás Rivera -----------------------------------------------------------
DECLARE @page INT = (SELECT TOP 1 id_page FROM dbo.generated_page WHERE owner_user_id = @nico AND title = N'Mis solicitudes abiertas' ORDER BY id_page);
IF @page IS NULL
BEGIN
  INSERT INTO dbo.generated_page (title, owner_user_id, author_agent_code, status) VALUES (N'Mis solicitudes abiertas', @nico, N'horus', N'active');
  SET @page = SCOPE_IDENTITY();
  DECLARE @version INT;
  INSERT INTO dbo.generated_page_version (id_page, version, spec, spec_hash, library_version, created_by, created_by_agent)
  VALUES (@page, 1, @spec, @specHash, N'pages-1', @nico, N'horus');
  SET @version = SCOPE_IDENTITY();
  INSERT INTO dbo.generated_page_data_source (id_version, source_key) VALUES (@version, N'my_requests');
  UPDATE dbo.generated_page SET current_version_id = @version WHERE id_page = @page;
END

-- 5. API permission codes for the kronos MCP (not granted to anyone) -------------------------
IF NOT EXISTS (SELECT 1 FROM dbo.api_permission WHERE code = N'dashboard_sources_list')
  INSERT INTO dbo.api_permission (code, [system], group_label, label, description, active, display_order, access_kind)
  VALUES (N'dashboard_sources_list', N'synerlink', N'Tableros', N'Ver los orígenes de datos de una persona',
          N'Lista solo los orígenes de datos que la persona puede usar en "Mis tableros".', 1, 1300, N'consulta');
IF NOT EXISTS (SELECT 1 FROM dbo.api_permission WHERE code = N'dashboard_save')
  INSERT INTO dbo.api_permission (code, [system], group_label, label, description, active, display_order, access_kind)
  VALUES (N'dashboard_save', N'synerlink', N'Tableros', N'Guardar un tablero privado',
          N'Valida la definición y los orígenes del dueño y la guarda como tablero privado. Exige código de agente.', 1, 1310, N'escritura');

-- Automatic validation ------------------------------------------------------------------------
DECLARE @sources INT = (SELECT COUNT(*) FROM dbo.data_source WHERE source_key IN (N'my_requests', N'olp_sales_summary'));
DECLARE @grants INT = (SELECT COUNT(*) FROM dbo.subprocess_user_company WHERE id_subprocess = @sub);
DECLARE @pageOk INT = (SELECT COUNT(*) FROM dbo.generated_page p JOIN dbo.generated_page_version v ON v.id_version = p.current_version_id WHERE p.id_page = @page);
DECLARE @tasks INT = (SELECT COUNT(*) FROM dbo.task_process_category t JOIN dbo.user_task_request_general u ON u.id_task = t.id WHERE t.id_process_category = @shareProc);
DECLARE @perms INT = (SELECT COUNT(*) FROM dbo.api_permission WHERE code IN (N'dashboard_sources_list', N'dashboard_save'));
DECLARE @permGrants INT = (SELECT COUNT(*) FROM dbo.api_client_permission WHERE permission_code IN (N'dashboard_sources_list', N'dashboard_save'));
IF @sources <> 2 OR @grants NOT BETWEEN 1 AND 2 OR @pageOk <> 1 OR @tasks < 1 OR @perms <> 2 OR @permGrants <> 0
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53124, N'Validation failed: the "Mis tableros" seed is incomplete or a permission is granted.', 1;
END

COMMIT TRANSACTION;

SELECT @sub AS id_subprocess, @grants AS menu_grants, @shareProc AS share_process_id, @page AS sample_page_id,
       @srcRequests AS my_requests_id, @srcSales AS olp_sales_summary_id, @perms AS api_permissions, @@TRANCOUNT AS open_transactions;
