/*
  PROD (NOT EXECUTED) — DATABASE: KRONOSDB. Run after 2026-12-10-my-dashboards-PROD.sql and the (pending) PROD seed,
  outside office hours (7–19), with a COPY_ONLY backup. Needs Nicolás Rivera authorization for the pass to production.
  "Mis tableros" interactive (filters, cross-filter, drill-down, pivot, Excel export). 2026-12-10.
  Authorized by Nicolás Rivera, SynerLink conversation 6, messages 1721–1723.

  WHAT IT DOES (idempotent, no sample page in PROD):
    1. data_source_query_log: event CHECK also accepts 'export' (no-op if the table was created with the updated PROD script).
    2. data_source catalog rows (only if they exist): allowed_columns = declared dimensions/measures; OLP max_rows 500.
  Reversal: drop/re-add the CHECK without 'export' (after re-labelling export rows) and restore the previous columns.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB'
  THROW 53151, N'Unexpected database: this script is only for KRONOSDB (production).', 1;
IF OBJECT_ID(N'dbo.data_source_query_log', N'U') IS NULL
  THROW 53152, N'Run 2026-12-10-my-dashboards-PROD.sql first.', 1;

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

DECLARE @ck INT = (SELECT COUNT(*) FROM sys.check_constraints WHERE name = N'data_source_query_log_event_ck' AND definition LIKE N'%export%');
DECLARE @olpOk INT = (SELECT COUNT(*) FROM dbo.data_source WHERE source_key = N'olp_sales_summary' AND allowed_columns = N'company,zone,department,city,salesperson,customer,invoice,product,month,date,net_sales,invoices,units,group,documents' AND max_rows = 500);
DECLARE @reqOk INT = (SELECT COUNT(*) FROM dbo.data_source WHERE source_key = N'my_requests' AND allowed_columns = N'id,subject,process,responsible,company,status,created_at,age_days,group,month,count,date,request,requests');
DECLARE @sources INT = (SELECT COUNT(*) FROM dbo.data_source WHERE source_key IN (N'olp_sales_summary', N'my_requests'));
DECLARE @expected INT = @sources;
IF @ck <> 1 OR (@olpOk + @reqOk) <> @expected
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53153, N'Validation failed: nothing was changed.', 1;
END;
COMMIT TRANSACTION;
SELECT @ck AS export_check, @olpOk AS olp_catalog, @reqOk AS requests_catalog, @@TRANCOUNT AS open_transactions;
