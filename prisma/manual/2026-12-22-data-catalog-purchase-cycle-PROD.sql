/*
  MANUAL STEP (PRODUCTION), database KRONOSDB. NOT EXECUTED: needs the explicit authorization of the owner.
  Catalog source purchase_cycle (label shown to users: Ciclo de compras): creation and authorization
  times of every purchase step. It reads the stored snapshot (purchase_cycle_chain), never SAP.
  Run AFTER 2026-12-22-purchase-cycle-snapshot-*.sql and AFTER the code is live.
  Requested in SynerLink production conversation 1, message 59835 (2026-12-22).

  WHAT IT DOES (idempotent, no DDL):
    1. data_source + data_catalog_source (origin sap_documents, family purchase_cycle, date ChainDate).
    2. 51 fields. No amounts, no prices.
    3. Row rule company: only the companies of the viewer (enforced on the server).
    4. Access: ONLY the requester. 5. Change-log row.
    6. scheduled_job: incremental refresh every 15 minutes (06:07-19:52, Monday to Saturday) and a
       full one every night at 03:30. The first run of each company is always full.
  Run AFTER the code is live: before it, the source fails closed (unknown family).
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK + THROW.
  Rollback: 2026-12-22-data-catalog-purchase-cycle-rollback.sql
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB') THROW 53401, N'Unexpected database.', 1;
IF OBJECT_ID(N'dbo.data_catalog_source', N'U') IS NULL THROW 53402, N'The data catalog is not installed.', 1;
DECLARE @nico NVARCHAR(255) = (SELECT TOP 1 id FROM dbo.[user] WHERE LOWER(email) = N'nicolas.rivera@gsslatam.com');
IF @nico IS NULL THROW 53403, N'Owner user not found.', 1;
DECLARE @fields TABLE (column_name NVARCHAR(128), field_key NVARCHAR(32), label NVARCHAR(80), kind NVARCHAR(12), data_type NVARCHAR(12),
  allowed_aggs NVARCHAR(60) NULL, default_agg NVARCHAR(10) NULL, sensitivity NVARCHAR(12), is_filterable BIT, is_groupable BIT, is_list BIT, hierarchies NVARCHAR(200) NULL, format NVARCHAR(12), sort_order INT);
INSERT INTO @fields VALUES
  (N'CompanyName', N'company', N'Empresa', N'dimension', N'text', NULL, NULL, N'normal', 1, 1, 1, N'chain:1', N'text', 10),
  (N'ChainLabel', N'chain', N'Cadena (solicitud › orden › factura)', N'dimension', N'text', NULL, NULL, N'normal', 0, 1, 1, N'chain:4', N'text', 20),
  (N'Supplier', N'supplier', N'Proveedor', N'dimension', N'text', NULL, NULL, N'normal', 1, 1, 1, N'chain:3', N'text', 30),
  (N'CurrentStep', N'step', N'Paso actual', N'dimension', N'text', NULL, NULL, N'normal', 1, 1, 1, NULL, N'text', 40),
  (N'RequestCreatedAt', N'request_created_at', N'Solicitud creada', N'dimension', N'text', NULL, NULL, N'normal', 0, 0, 1, NULL, N'text', 50),
  (N'RequestAuthorizedAt', N'request_authorized_at', N'Solicitud autorizada', N'dimension', N'text', NULL, NULL, N'normal', 0, 0, 1, NULL, N'text', 60),
  (N'OrderCreatedAt', N'order_created_at', N'Orden creada', N'dimension', N'text', NULL, NULL, N'normal', 0, 0, 1, NULL, N'text', 70),
  (N'OrderAuthorizedAt', N'order_authorized_at', N'Orden autorizada', N'dimension', N'text', NULL, NULL, N'normal', 0, 0, 1, NULL, N'text', 80),
  (N'InvoiceCreatedAt', N'invoice_created_at', N'Factura creada', N'dimension', N'text', NULL, NULL, N'normal', 0, 0, 1, NULL, N'text', 90),
  (N'InvoiceAuthorizedAt', N'invoice_authorized_at', N'Factura autorizada', N'dimension', N'text', NULL, NULL, N'normal', 0, 0, 1, NULL, N'text', 100),
  (N'InvoicePostedAt', N'invoice_posted_at', N'Factura contabilizada', N'dimension', N'text', NULL, NULL, N'normal', 0, 0, 1, NULL, N'text', 110),
  (N'PaidAt', N'paid_at', N'Primer pago', N'dimension', N'text', NULL, NULL, N'normal', 0, 0, 1, NULL, N'text', 120),
  (N'ReceivedAt', N'received_at', N'Primera entrada de mercancía', N'dimension', N'text', NULL, NULL, N'normal', 0, 0, 0, NULL, N'text', 130),
  (N'CreditNoteAt', N'credit_note_at', N'Primera nota crédito', N'dimension', N'text', NULL, NULL, N'normal', 0, 0, 0, NULL, N'text', 140),
  (N'Origin', N'origin', N'Origen', N'dimension', N'text', NULL, NULL, N'normal', 1, 1, 0, NULL, N'text', 150),
  (N'Requester', N'requester', N'Solicitante', N'dimension', N'text', NULL, NULL, N'normal', 1, 1, 0, NULL, N'text', 160),
  (N'Buyer', N'buyer', N'Comprador', N'dimension', N'text', NULL, NULL, N'normal', 1, 1, 0, N'chain:2', N'text', 170),
  (N'OrderApprover', N'order_approver', N'Autorizador de la orden', N'dimension', N'text', NULL, NULL, N'normal', 1, 1, 0, NULL, N'text', 180),
  (N'InvoiceApprover', N'invoice_approver', N'Autorizador de la factura', N'dimension', N'text', NULL, NULL, N'normal', 1, 1, 0, NULL, N'text', 190),
  (N'Freshness', N'freshness', N'Última actualización de los datos', N'dimension', N'text', NULL, NULL, N'normal', 1, 1, 0, NULL, N'text', 200),
  (N'RequestLabel', N'request', N'Solicitud', N'dimension', N'text', NULL, NULL, N'normal', 0, 1, 0, NULL, N'text', 210),
  (N'OrderLabel', N'order', N'Orden de compra', N'dimension', N'text', NULL, NULL, N'normal', 0, 1, 0, NULL, N'text', 220),
  (N'InvoiceLabel', N'invoice', N'Factura', N'dimension', N'text', NULL, NULL, N'normal', 0, 1, 0, NULL, N'text', 230),
  (N'ReceiptLabel', N'receipt', N'Entrada de mercancía', N'dimension', N'text', NULL, NULL, N'normal', 0, 0, 0, NULL, N'text', 240),
  (N'CreditNoteLabel', N'credit_note', N'Nota crédito', N'dimension', N'text', NULL, NULL, N'normal', 0, 0, 0, NULL, N'text', 250),
  (N'PaymentLabel', N'payment', N'Pago', N'dimension', N'text', NULL, NULL, N'normal', 0, 0, 0, NULL, N'text', 260),
  (N'RequestKey', N'requests', N'Solicitudes', N'measure', N'text', N'count', N'count', N'normal', 0, 0, 0, NULL, N'count', 270),
  (N'OrderKey', N'orders', N'Órdenes', N'measure', N'text', N'count', N'count', N'normal', 0, 0, 0, NULL, N'count', 280),
  (N'InvoiceKey', N'invoices', N'Facturas', N'measure', N'text', N'count', N'count', N'normal', 0, 0, 0, NULL, N'count', 290),
  (N'ReceivedOrderKey', N'received_orders', N'Órdenes con entrada de mercancía', N'measure', N'text', N'count', N'count', N'normal', 0, 0, 0, NULL, N'count', 300),
  (N'PaidInvoiceKey', N'paid_invoices', N'Facturas con pago', N'measure', N'text', N'count', N'count', N'normal', 0, 0, 0, NULL, N'count', 310),
  (N'RequestApprovalHours', N'req_approval_h', N'Horas: autorizar la solicitud', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 320),
  (N'RequestApprovalDays', N'req_approval_d', N'Días hábiles: autorizar la solicitud', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 330),
  (N'RequestToOrderHours', N'req_to_order_h', N'Horas: de solicitud autorizada a orden creada', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 340),
  (N'RequestToOrderDays', N'req_to_order_d', N'Días hábiles: de solicitud autorizada a orden creada', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 350),
  (N'OrderApprovalHours', N'order_approval_h', N'Horas: autorizar la orden', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 360),
  (N'OrderApprovalDays', N'order_approval_d', N'Días hábiles: autorizar la orden', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 370),
  (N'OrderToReceiptHours', N'order_to_receipt_h', N'Horas: de orden autorizada a entrada de mercancía', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 380),
  (N'OrderToReceiptDays', N'order_to_receipt_d', N'Días hábiles: de orden autorizada a entrada de mercancía', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 390),
  (N'OrderToInvoiceHours', N'order_to_inv_h', N'Horas: de orden autorizada a factura creada', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 400),
  (N'OrderToInvoiceDays', N'order_to_inv_d', N'Días hábiles: de orden autorizada a factura creada', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 410),
  (N'ReceiptToInvoiceHours', N'receipt_to_inv_h', N'Horas: de entrada de mercancía a factura creada', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 420),
  (N'ReceiptToInvoiceDays', N'receipt_to_inv_d', N'Días hábiles: de entrada de mercancía a factura creada', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 430),
  (N'InvoiceApprovalHours', N'inv_approval_h', N'Horas: autorizar la factura', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 440),
  (N'InvoiceApprovalDays', N'inv_approval_d', N'Días hábiles: autorizar la factura', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 450),
  (N'InvoicePostingHours', N'inv_posting_h', N'Horas: de factura autorizada a contabilizada', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 460),
  (N'InvoicePostingDays', N'inv_posting_d', N'Días hábiles: de factura autorizada a contabilizada', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 470),
  (N'FullCycleHours', N'full_cycle_h', N'Horas: ciclo completo (solicitud creada a factura contabilizada)', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 480),
  (N'FullCycleDays', N'full_cycle_d', N'Días hábiles: ciclo completo (solicitud creada a factura contabilizada)', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 490),
  (N'PostingToPaymentDays', N'inv_to_payment_d', N'Días hábiles: de factura contabilizada a primer pago', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 500),
  (N'RequestToPaymentDays', N'req_to_payment_d', N'Días hábiles: de solicitud creada a primer pago', N'measure', N'number', N'median,avg,min,max,count', N'median', N'normal', 0, 0, 0, NULL, N'number', 510);

BEGIN TRANSACTION;
DECLARE @src INT = (SELECT id_data_source FROM dbo.data_source WHERE source_key = N'purchase_cycle');
IF @src IS NULL
BEGIN
  INSERT INTO dbo.data_source (source_key, label, description, owner_area, company_scope, id_company, allowed_columns, excluded_columns, row_filter, max_rows, active)
  VALUES (N'purchase_cycle', N'Ciclo de compras', N'Tiempos de cada paso de una compra, con fecha y hora reales de SAPSEND y SAP: creación y autorización de la solicitud, de la orden y de la factura, contabilización y pago. Una fila por cadena solicitud, orden y factura; cada documento cuenta una vez. Un paso sin fecha sale como Sin registro. Los datos se actualizan cada 15 minutos.', N'Compras', N'viewer', NULL, N'', NULL, N'catalog', 500, 1);
  SET @src = SCOPE_IDENTITY();
END;
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_source WHERE id_data_source = @src)
  INSERT INTO dbo.data_catalog_source (id_data_source, origin_type, origin_connection, origin_object, date_column, max_lookback_months, max_facts, summary_label, override_code, version, updated_by)
  VALUES (@src, N'sap_documents', N'sap_sl', N'purchase_cycle', N'ChainDate', 24, 100000, N'Cadenas de compra', 0, 1, @nico);
INSERT INTO dbo.data_catalog_field (id_data_source, column_name, derivation, field_key, label, kind, data_type, allowed_aggs, default_agg, sensitivity, is_filterable, is_groupable, is_list, hierarchies, format, sort_order)
SELECT @src, f.column_name, NULL, f.field_key, f.label, f.kind, f.data_type, f.allowed_aggs, f.default_agg, f.sensitivity, f.is_filterable, f.is_groupable, f.is_list, f.hierarchies, f.format, f.sort_order
  FROM @fields f WHERE NOT EXISTS (SELECT 1 FROM dbo.data_catalog_field x WHERE x.id_data_source = @src AND x.field_key = f.field_key);
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_row_rule WHERE id_data_source = @src)
  INSERT INTO dbo.data_catalog_row_rule (id_data_source, rule_type, rule_key, column_name, mapping, note, created_by)
  VALUES (@src, N'company', NULL, N'CompanyId', NULL, N'Only the companies of the viewer (each company reads its own Service Layer)', @nico);
IF NOT EXISTS (SELECT 1 FROM dbo.data_source_access WHERE id_data_source = @src)
  INSERT INTO dbo.data_source_access (id_data_source, id_user, note, created_by)
  VALUES (@src, @nico, N'Only the requester (SynerLink production conversation 1, message 59835)', @nico);
IF NOT EXISTS (SELECT 1 FROM dbo.data_catalog_change_log WHERE source_key = N'purchase_cycle' AND entity = N'source' AND action = N'create')
  INSERT INTO dbo.data_catalog_change_log (id_data_source, source_key, entity, action, changed_by, detail)
  VALUES (@src, N'purchase_cycle', N'source', N'create', @nico, N'{"script":"2026-12-22-data-catalog-purchase-cycle","origin":"sap_documents/purchase_cycle"}');

-- next_run_date is stored in UTC (lib/scheduler/runner.js). The first run of a company is always full.
IF NOT EXISTS (SELECT 1 FROM dbo.scheduled_job WHERE job_type = N'purchase_cycle_refresh' AND payload LIKE N'%incremental%')
  INSERT INTO dbo.scheduled_job (name, job_type, payload, cron_expression, next_run_date, active, source_module, created_by)
  VALUES (N'Ciclo de compras · actualización desde SAP', N'purchase_cycle_refresh', N'{"mode":"incremental"}', N'7,22,37,52 6-19 * * 1-6', DATEADD(MINUTE, 2, GETUTCDATE()), 1, N'data-catalog', N'purchase-cycle-snapshot');
IF NOT EXISTS (SELECT 1 FROM dbo.scheduled_job WHERE job_type = N'purchase_cycle_refresh' AND payload LIKE N'%full%')
  INSERT INTO dbo.scheduled_job (name, job_type, payload, cron_expression, next_run_date, active, source_module, created_by)
  VALUES (N'Ciclo de compras · lectura nocturna completa', N'purchase_cycle_refresh', N'{"mode":"full"}', N'30 3 * * *', DATEADD(MINUTE, 510, CONVERT(DATETIME, CONVERT(DATE, DATEADD(DAY, 1, GETDATE())))), 1, N'data-catalog', N'purchase-cycle-snapshot');

DECLARE @j INT = (SELECT COUNT(*) FROM dbo.scheduled_job WHERE job_type = N'purchase_cycle_refresh');
DECLARE @f INT = (SELECT COUNT(*) FROM dbo.data_catalog_field WHERE id_data_source = @src);
DECLARE @r INT = (SELECT COUNT(*) FROM dbo.data_catalog_row_rule WHERE id_data_source = @src AND rule_type = N'company');
DECLARE @c INT = (SELECT COUNT(*) FROM dbo.data_catalog_source WHERE id_data_source = @src AND origin_type = N'sap_documents' AND origin_object = N'purchase_cycle');
IF @f <> 51 OR @r <> 1 OR @c <> 1 OR @j <> 2
BEGIN ROLLBACK TRANSACTION; THROW 53404, N'Validation failed: unexpected counts. Nothing was changed.', 1; END;
COMMIT TRANSACTION;
SELECT @src AS id_data_source, @f AS fields, @r AS company_rules, @j AS jobs;
