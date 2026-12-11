/*
  MANUAL STEP (PROD) — NOT EXECUTED — purchases_summary: the first source defined ONLY through the «Catálogo de datos».
  DATABASE: KRONOSDB (production). Run AFTER 2026-12-10-data-catalog-PROD.sql, outside office hours, with Nicolás's authorization.
  Authorized by Nicolás Rivera, SynerLink testing conversation 6, message 1809 ("necesito ahora las compras").

  WHAT IT DOES (idempotent):
    1. data_catalog_source.origin_type also accepts 'sap_documents' (SAP B1 documents read by Service Layer,
       GET only, same path as olp_sales_summary; no SQL against SAP, no SAP objects).
    2. data_source purchases_summary («Compras»), company scope = the viewer's companies, max 500 rows.
    3. Catalog origin: connection sap_sl, family purchases (purchase invoices minus purchase credit notes,
       not cancelled, before VAT, local currency), date DocDate, 24 months back, 20.000 rows read.
    4. 15 fields (company, supplier, buyer, document type, document, date, currency, item group, product,
       cost center, warehouse; net amount, documents, units; unit price = SENSITIVE).
       The measure key is net_amount (label «Compras netas»): the code floor of sensitive names
       (lib/my-dashboards/columns.ts) blocks any key containing "purchase" (purchase prices).
    5. Row rule: company (CompanyId) = the viewer's companies. Access: ONLY Nicolás Rivera.
    6. Change-log row.

  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK+THROW.
  ROLLBACK: 2026-12-10-data-catalog-purchases-rollback-TEST.sql.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB'
  THROW 53251, N'Unexpected database: this script is only for KRONOSDB (production).', 1;
IF OBJECT_ID(N'dbo.data_catalog_source', N'U') IS NULL
  THROW 53252, N'Run 2026-12-10-data-catalog-PROD.sql first.', 1;

DECLARE @nico NVARCHAR(255) = (SELECT TOP 1 id FROM dbo.[user] WHERE LOWER(email) = N'nicolas.rivera@gsslatam.com');
IF @nico IS NULL THROW 53253, N'Nicolás Rivera not found.', 1;

BEGIN TRANSACTION;

-- 1. origin_type 'sap_documents' --------------------------------------------------------------------
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'data_catalog_source_origin_type_ck'
            AND definition NOT LIKE N'%sap_documents%')
BEGIN
  ALTER TABLE dbo.data_catalog_source DROP CONSTRAINT data_catalog_source_origin_type_ck;
  ALTER TABLE dbo.data_catalog_source ADD CONSTRAINT data_catalog_source_origin_type_ck CHECK (origin_type IN (N'sql_view', N'sap_documents'));
END;

-- 2-3. Source --------------------------------------------------------------------------------------------
DECLARE @src INT = (SELECT id_data_source FROM dbo.data_source WHERE source_key = N'purchases_summary');
IF @src IS NULL
BEGIN
  INSERT INTO dbo.data_source (source_key, label, description, owner_area, company_scope, id_company, allowed_columns, excluded_columns, row_filter, max_rows, active)
  VALUES (N'purchases_summary', N'Compras',
          N'Compras netas: facturas de proveedor menos notas crédito de proveedor, sin IVA, en moneda local, de las empresas de quien ve (SAP, solo lectura).',
          N'Compras', N'viewer', NULL, N'', NULL, N'catalog', 500, 1);
  SET @src = SCOPE_IDENTITY();
END;
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_source WHERE id_data_source = @src)
  EXEC sp_executesql N'INSERT INTO dbo.data_catalog_source (id_data_source, origin_type, origin_connection, origin_object, date_column, max_lookback_months, max_facts, summary_label, override_code, version, updated_by)
    VALUES (@s, N''sap_documents'', N''sap_sl'', N''purchases'', N''DocDate'', 24, 20000, N''Documentos de compra'', 0, 1, @u)', N'@s INT, @u NVARCHAR(255)', @s = @src, @u = @nico;

-- 4. Fields ----------------------------------------------------------------------------------------------
DECLARE @fields TABLE (column_name NVARCHAR(128), field_key NVARCHAR(32), label NVARCHAR(80), kind NVARCHAR(12), data_type NVARCHAR(12),
  allowed_aggs NVARCHAR(60) NULL, default_agg NVARCHAR(10) NULL, sensitivity NVARCHAR(12), is_filterable BIT, is_groupable BIT, is_list BIT, hierarchies NVARCHAR(200) NULL, format NVARCHAR(12), sort_order INT);
INSERT INTO @fields VALUES
  (N'CompanyName',     N'company',     N'Empresa',            N'dimension', N'text',   NULL,              NULL,    N'normal',    1, 1, 1, N'buying:1', N'text',   10),
  (N'SalesPersonName', N'buyer',       N'Comprador',          N'dimension', N'text',   NULL,              NULL,    N'normal',    1, 1, 1, N'buying:2', N'text',   20),
  (N'CardName',        N'supplier',    N'Proveedor',          N'dimension', N'text',   NULL,              NULL,    N'normal',    1, 1, 1, N'buying:3', N'text',   30),
  (N'DocLabel',        N'document',    N'Documento',          N'dimension', N'text',   NULL,              NULL,    N'normal',    0, 1, 1, N'buying:4', N'text',   40),
  (N'DocDate',         N'doc_date',    N'Fecha del documento',N'dimension', N'date',   NULL,              NULL,    N'normal',    0, 0, 1, NULL,        N'date',   50),
  (N'DocType',         N'doc_type',    N'Tipo de documento',  N'dimension', N'text',   NULL,              NULL,    N'normal',    1, 1, 0, NULL,        N'text',   60),
  (N'DocCurrency',     N'currency',    N'Moneda',             N'dimension', N'text',   NULL,              NULL,    N'normal',    1, 1, 0, NULL,        N'text',   70),
  (N'ItemGroup',       N'item_group',  N'Grupo de artículos', N'dimension', N'text',   NULL,              NULL,    N'normal',    1, 1, 0, N'items:1',  N'text',   80),
  (N'ItemLabel',       N'product',     N'Producto',           N'dimension', N'text',   NULL,              NULL,    N'normal',    1, 1, 0, N'items:2',  N'text',   90),
  (N'CostingCode',     N'cost_center', N'Centro de costo',    N'dimension', N'text',   NULL,              NULL,    N'normal',    1, 1, 0, NULL,        N'text',  100),
  (N'WarehouseCode',   N'warehouse',   N'Bodega',             N'dimension', N'text',   NULL,              NULL,    N'normal',    1, 1, 0, NULL,        N'text',  110),
  (N'NetAmount',       N'net_amount',  N'Compras netas',      N'measure',   N'number', N'sum,avg,min,max', N'sum',   N'normal',    0, 0, 1, NULL,        N'money', 120),
  (N'DocKey',          N'documents',   N'Documentos',         N'measure',   N'text',   N'count',          N'count', N'normal',    0, 0, 0, NULL,        N'count', 130),
  (N'Quantity',        N'units',       N'Unidades',           N'measure',   N'number', N'sum,avg,min,max', N'sum',   N'normal',    0, 0, 0, NULL,        N'number',140),
  (N'UnitPrice',       N'unit_price',  N'Precio unitario',    N'measure',   N'number', N'avg,min,max',     N'avg',   N'sensitive', 0, 0, 0, NULL,        N'money', 150);
INSERT INTO dbo.data_catalog_field (id_data_source, column_name, derivation, field_key, label, kind, data_type, allowed_aggs, default_agg, sensitivity, is_filterable, is_groupable, is_list, hierarchies, format, sort_order)
SELECT @src, f.column_name, NULL, f.field_key, f.label, f.kind, f.data_type, f.allowed_aggs, f.default_agg, f.sensitivity, f.is_filterable, f.is_groupable, f.is_list, f.hierarchies, f.format, f.sort_order
  FROM @fields f
 WHERE NOT EXISTS (SELECT 1 FROM dbo.data_catalog_field x WHERE x.id_data_source = @src AND x.field_key = f.field_key);

-- 5. Row rule and access ---------------------------------------------------------------------------------
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_row_rule WHERE id_data_source = @src)
  INSERT INTO dbo.data_catalog_row_rule (id_data_source, rule_type, rule_key, column_name, mapping, note, created_by)
  VALUES (@src, N'company', NULL, N'CompanyId', NULL, N'Only the companies of the viewer (each company reads its own Service Layer)', @nico);
IF NOT EXISTS (SELECT 1 FROM dbo.data_source_access WHERE id_data_source = @src)
  INSERT INTO dbo.data_source_access (id_data_source, id_user, note, created_by)
  VALUES (@src, @nico, N'Pilot: only Nicolás Rivera (SynerLink testing conv 6 msg 1809)', @nico);

-- 6. Change log ------------------------------------------------------------------------------------------
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_change_log WHERE source_key = N'purchases_summary' AND entity = N'source' AND action = N'create')
  INSERT INTO dbo.data_catalog_change_log (id_data_source, source_key, entity, action, changed_by, detail)
  VALUES (@src, N'purchases_summary', N'source', N'create', @nico, N'{"script":"2026-12-10-data-catalog-purchases-PROD.sql","origin":"sap_documents/purchases","access":"Nicolás only"}');

-- Validation ---------------------------------------------------------------------------------------------
DECLARE @f INT = (SELECT COUNT(*) FROM dbo.data_catalog_field WHERE id_data_source = @src);
DECLARE @r INT = (SELECT COUNT(*) FROM dbo.data_catalog_row_rule WHERE id_data_source = @src);
DECLARE @a INT = (SELECT COUNT(*) FROM dbo.data_source_access WHERE id_data_source = @src);
DECLARE @s INT = (SELECT COUNT(*) FROM dbo.data_catalog_field WHERE id_data_source = @src AND sensitivity = N'sensitive');
DECLARE @o INT = (SELECT COUNT(*) FROM dbo.data_catalog_source WHERE id_data_source = @src AND origin_type = N'sap_documents');
IF @f <> 15 OR @r <> 1 OR @a <> 1 OR @s <> 1 OR @o <> 1
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53254, N'Validation failed: unexpected counts. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT @src AS purchases_summary_id, @f AS fields, @r AS row_rules, @a AS access_rows, @s AS sensitive_fields;
