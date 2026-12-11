/*
  APPLY (TEST ONLY) — DATABASE: KRONOSDB_PRUEBAS. Run after 2026-12-10-my-dashboards-TEST.sql and -seed-TEST.sql.
  "Mis tableros" interactive (filters, cross-filter, drill-down, pivot, Excel export). 2026-12-10.
  Authorized by Nicolás Rivera, SynerLink conversation 6, messages 1721–1723.

  WHAT IT DOES (idempotent):
    1. data_source_query_log: event CHECK also accepts 'export'.
    2. data_source: allowed_columns = declared dimensions/measures; olp_sales_summary max_rows 500.
    3. Sample page "Ventas OLP (piloto)" (Nicolás Rivera): new version with slicers, KPIs with sparklines,
       zone chart (cross-filter), drill-down, pivot table and customer table (library pages-2).
  Reversal: 2026-12-10-my-dashboards-interactive-rollback-TEST.sql.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53131, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;
IF OBJECT_ID(N'dbo.data_source_query_log', N'U') IS NULL
  THROW 53132, N'Run 2026-12-10-my-dashboards-TEST.sql first.', 1;

DECLARE @nico NVARCHAR(255) = (SELECT TOP 1 id FROM dbo.[user] WHERE LOWER(LTRIM(RTRIM(email))) = N'nicolas.rivera@gsslatam.com');
DECLARE @page INT = (SELECT TOP 1 id_page FROM dbo.generated_page WHERE title = N'Ventas OLP (piloto)' AND owner_user_id = @nico AND status = N'active' ORDER BY id_page);
DECLARE @hash CHAR(64) = '952e9df7245dc27a459cc5882598317fae8371715bb658996dd62362f768ee4e';
DECLARE @spec NVARCHAR(MAX) = N'root = Stack([filters, kpis, charts, drill, pivot, detail])
filters = Stack([zone, seller, customer, dates], "row")
zone = Slicer("zone", "Zona")
seller = Slicer("salesperson", "Vendedor")
customer = Slicer("customer", "Cliente")
dates = DateRange("date", "Fecha", 6)
kpis = Stack([sales, docs, ticket], "row")
sales = SourceStat("olp_sales_summary", {measure: "net_sales", sparkline: true}, "Venta neta", "sin IVA, menos notas crédito")
docs = SourceStat("olp_sales_summary", {measure: "invoices", sparkline: true}, "Documentos", "facturas y notas crédito")
ticket = SourceStat("olp_sales_summary", {measure: "net_sales", agg: "avg", sparkline: true}, "Valor promedio por documento")
charts = Stack([byZone, byMonth], "row")
byZone = SourceChart("olp_sales_summary", {groupBy: "zone"}, "bar", "Venta por zona (clic para filtrar)")
byMonth = SourceChart("olp_sales_summary", {groupBy: "month"}, "line", "Venta neta por mes")
drill = SourceChart("olp_sales_summary", {drill: "sales", limit: 15}, "barH", "Explorar: empresa, zona, vendedor, cliente y documento")
pivot = PivotTable("olp_sales_summary", {rows: "zone", columns: "month", values: "net_sales", agg: "sum"}, "Tabla dinámica")
detail = SourceTable("olp_sales_summary", {groupBy: "customer", limit: 50}, "Clientes")';

BEGIN TRANSACTION;

-- 1. Audit event 'export' (Excel export of the current view).
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'data_source_query_log_event_ck' AND definition NOT LIKE N'%export%')
BEGIN
  ALTER TABLE dbo.data_source_query_log DROP CONSTRAINT data_source_query_log_event_ck;
  ALTER TABLE dbo.data_source_query_log WITH CHECK ADD CONSTRAINT data_source_query_log_event_ck
    CHECK (event IN (N'page_view', N'query', N'denied', N'error', N'save', N'share', N'rate_limited', N'export'));
END;

-- 2. Catalog: declared dimensions and measures become allowed columns; OLP export cap 50 -> 500 rows.
UPDATE dbo.data_source
   SET allowed_columns = N'company,zone,department,city,salesperson,customer,invoice,product,month,date,net_sales,invoices,units,group,documents', max_rows = 500,
       description = N'Ventas netas de ONE LATAM PHARMA (facturas menos notas crédito, sin IVA) por zona, departamento, ciudad, vendedor, cliente, documento, producto y mes. Sin costos ni márgenes.',
       updated_at = SYSUTCDATETIME()
 WHERE source_key = N'olp_sales_summary';
UPDATE dbo.data_source
   SET allowed_columns = N'id,subject,process,responsible,company,status,created_at,age_days,group,month,count,date,request,requests', updated_at = SYSUTCDATETIME()
 WHERE source_key = N'my_requests';

-- 3. Sample page: new version (only when the current one is not this definition yet).
DECLARE @newVersion INT = NULL;
IF @page IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.generated_page p JOIN dbo.generated_page_version v ON v.id_version = p.current_version_id
                                      WHERE p.id_page = @page AND v.spec_hash = @hash)
BEGIN
  DECLARE @next INT = (SELECT ISNULL(MAX(version), 0) + 1 FROM dbo.generated_page_version WHERE id_page = @page);
  DECLARE @ids TABLE (id INT);
  INSERT INTO dbo.generated_page_version (id_page, version, spec, spec_hash, library_version, created_by, created_by_agent)
  OUTPUT INSERTED.id_version INTO @ids
  VALUES (@page, @next, @spec, @hash, N'pages-2', @nico, N'horus');
  SET @newVersion = (SELECT TOP 1 id FROM @ids);
  INSERT INTO dbo.generated_page_data_source (id_version, source_key) VALUES (@newVersion, N'olp_sales_summary');
  UPDATE dbo.generated_page SET current_version_id = @newVersion, updated_at = SYSUTCDATETIME() WHERE id_page = @page;
END;

DECLARE @ck INT = (SELECT COUNT(*) FROM sys.check_constraints WHERE name = N'data_source_query_log_event_ck' AND definition LIKE N'%export%');
DECLARE @olpOk INT = (SELECT COUNT(*) FROM dbo.data_source WHERE source_key = N'olp_sales_summary' AND allowed_columns = N'company,zone,department,city,salesperson,customer,invoice,product,month,date,net_sales,invoices,units,group,documents' AND max_rows = 500);
DECLARE @reqOk INT = (SELECT COUNT(*) FROM dbo.data_source WHERE source_key = N'my_requests' AND allowed_columns = N'id,subject,process,responsible,company,status,created_at,age_days,group,month,count,date,request,requests');
DECLARE @sources INT = (SELECT COUNT(*) FROM dbo.data_source WHERE source_key IN (N'olp_sales_summary', N'my_requests'));
DECLARE @pageOk INT = (SELECT COUNT(*) FROM dbo.generated_page p JOIN dbo.generated_page_version v ON v.id_version = p.current_version_id
                        WHERE p.id_page = @page AND v.spec_hash = @hash AND v.library_version = N'pages-2');
IF @ck <> 1 OR @olpOk <> 1 OR @reqOk <> 1 OR @sources <> 2 OR (@page IS NOT NULL AND @pageOk <> 1)
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53133, N'Validation failed: nothing was changed.', 1;
END;
COMMIT TRANSACTION;

SELECT @ck AS export_check, @olpOk AS olp_catalog, @reqOk AS requests_catalog, @page AS sample_page, @newVersion AS new_version_id, @@TRANCOUNT AS open_transactions;
