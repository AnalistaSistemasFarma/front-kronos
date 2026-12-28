-- PRODUCTION. Run only after the TEST version was validated (KRONOSDB_PRUEBAS).
-- Export clarification automation: customer-product master, autofill, rows copied to each area.
-- Additive and idempotent. Rollback: 2026-12-28-export-clarification-automation-rollback.sql
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() = N'KRONOSDB_PRUEBAS'
  THROW 51450, N'Wrong database: use the TEST script on the test database.', 1;

BEGIN TRY
  BEGIN TRANSACTION;

  /* 1. Customer–product master (DATOS sheet of the export workbook). Loaded from the module screen. */
  IF OBJECT_ID(N'dbo.export_customer_product', N'U') IS NULL
    CREATE TABLE dbo.export_customer_product (
      id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_export_customer_product PRIMARY KEY,
      customer_name NVARCHAR(255) NOT NULL,
      customer_key NVARCHAR(255) NOT NULL,
      item_code NVARCHAR(100) NOT NULL,
      product_name NVARCHAR(400) NULL,
      presentation NVARCHAR(150) NULL,
      incoterm NVARCHAR(20) NULL,
      country NVARCHAR(100) NULL,
      holder NVARCHAR(150) NULL,
      units_per_box DECIMAL(18,4) NULL,
      marking NVARCHAR(150) NULL,
      destination NVARCHAR(400) NULL,
      selectivity NVARCHAR(60) NULL,
      dex_status NVARCHAR(60) NULL,
      loaded_by NVARCHAR(255) NOT NULL,
      loaded_at DATETIME2(0) NOT NULL CONSTRAINT DF_export_customer_product_loaded DEFAULT (SYSUTCDATETIME()),
      CONSTRAINT UQ_export_customer_product UNIQUE (customer_key, item_code)
    );
  IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_export_customer_product_item' AND object_id = OBJECT_ID(N'dbo.export_customer_product'))
    CREATE INDEX IX_export_customer_product_item ON dbo.export_customer_product (item_code);

  /* 2. Flow «Aclaración de la orden de compra - Exportaciones», found by name (ids differ per database). */
  DECLARE @pc INT = (SELECT TOP 1 id FROM dbo.process_category WHERE process = N'Aclaración de la orden de compra - Exportaciones' ORDER BY id DESC);
  IF @pc IS NULL THROW 51460, N'The export clarification flow does not exist in this database.', 1;

  DECLARE @fCustomer INT = (SELECT id FROM dbo.process_form_field WHERE id_process_category = @pc AND field_label = N'Cliente');
  DECLARE @fIncoterm INT = (SELECT id FROM dbo.process_form_field WHERE id_process_category = @pc AND field_label = N'Incoterm');
  DECLARE @fCountry INT = (SELECT id FROM dbo.process_form_field WHERE id_process_category = @pc AND field_label = N'País');
  DECLARE @fProducts INT = (SELECT id FROM dbo.process_form_field WHERE id_process_category = @pc AND field_label = N'Productos de la orden de compra');
  DECLARE @fPlanning INT = (SELECT id FROM dbo.process_form_field WHERE id_process_category = @pc AND field_label = N'[Planeación] Inventario de materiales');
  DECLARE @fNeedsPurchase INT = (SELECT id FROM dbo.process_form_field WHERE id_process_category = @pc AND field_label = N'[Planeación] ¿Requiere compra de material?');
  DECLARE @fArts INT = (SELECT id FROM dbo.process_form_field WHERE id_process_category = @pc AND field_label = N'[Artes] Autorización de agotamiento o versión');
  DECLARE @fPurchases INT = (SELECT id FROM dbo.process_form_field WHERE id_process_category = @pc AND field_label = N'[Compras] Compra de material');
  DECLARE @fTechnical INT = (SELECT id FROM dbo.process_form_field WHERE id_process_category = @pc AND field_label = N'[Dirección Técnica] Condiciones del producto');
  DECLARE @fPlant INT = (SELECT id FROM dbo.process_form_field WHERE id_process_category = @pc AND field_label = N'[Planta] Acondicionamiento');
  IF @fCustomer IS NULL OR @fIncoterm IS NULL OR @fCountry IS NULL OR @fProducts IS NULL OR @fPlanning IS NULL OR @fNeedsPurchase IS NULL
     OR @fArts IS NULL OR @fPurchases IS NULL OR @fTechnical IS NULL OR @fPlant IS NULL
    THROW 51461, N'A field of the export clarification flow was renamed or is missing.', 1;

  /* 3. List options the master uses and the flow did not have. */
  IF NOT EXISTS (SELECT 1 FROM dbo.process_form_field_option WHERE id_form_field = @fIncoterm AND option_label = N'DDP')
    INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order)
    SELECT @fIncoterm, N'DDP', 1, ISNULL(MAX(display_order), 0) + 1 FROM dbo.process_form_field_option WHERE id_form_field = @fIncoterm;
  IF NOT EXISTS (SELECT 1 FROM dbo.process_form_field_option WHERE id_form_field = @fCountry AND option_label = N'Colombia')
    INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order)
    SELECT @fCountry, N'Colombia', 1, ISNULL(MAX(display_order), 0) + 1 FROM dbo.process_form_field_option WHERE id_form_field = @fCountry;
  IF NOT EXISTS (SELECT 1 FROM dbo.process_form_field_option WHERE id_form_field = @fCountry AND option_label = N'Costa Rica')
    INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order)
    SELECT @fCountry, N'Costa Rica', 1, ISNULL(MAX(display_order), 0) + 1 FROM dbo.process_form_field_option WHERE id_form_field = @fCountry;

  UPDATE dbo.process_form_field_option SET active = 1
   WHERE active = 0 AND ((id_form_field = @fIncoterm AND option_label = N'DDP')
      OR (id_form_field = @fCountry AND option_label IN (N'Colombia', N'Costa Rica')));

  /* 4. Planeación marks per material whether it is missing; only those rows reach Compras. */
  UPDATE dbo.process_form_field
     SET config_json = JSON_MODIFY(config_json, 'append $.columns',
           JSON_QUERY(N'{"key":"falta_material","label":"¿Falta material? (pasa a Compras)","type":"yesno","required":false}'))
   WHERE id = @fPlanning AND ISJSON(config_json) = 1 AND config_json NOT LIKE N'%"falta_material"%';

  /* 5. Autofill from the master: the customer proposes country/Incoterm/destination; each item its presentation and holder. */
  UPDATE dbo.process_form_field
     SET config_json = JSON_MODIFY(ISNULL(NULLIF(config_json, N''), N'{}'), '$.autofill', JSON_QUERY(N'{"source":"export_customer_product","role":"customer","fill":{"País":"country","Incoterm":"incoterm","Lugar de entrega (puerto o aeropuerto)":"destination"}}'))
   WHERE id = @fCustomer AND (config_json IS NULL OR config_json = N'' OR ISJSON(config_json) = 1);
  UPDATE dbo.process_form_field
     SET config_json = JSON_MODIFY(config_json, '$.autofill', JSON_QUERY(N'{"source":"export_customer_product","role":"item","match":"articulo","columns":{"presentacion":"presentation","titular":"holder"},"fill":{"País":"country","Incoterm":"incoterm","Lugar de entrega (puerto o aeropuerto)":"destination"}}'))
   WHERE id = @fProducts AND ISJSON(config_json) = 1;

  /* 6. Each area receives the order's products (rows are only added, never overwritten). */
  UPDATE dbo.process_form_field
     SET config_json = JSON_MODIFY(config_json, '$.prefill', JSON_QUERY(N'{"from":"Productos de la orden de compra","copy":["articulo"],"expand":{"column":"material","values":["Etiqueta","Inserto","Plegadiza"]}}'))
   WHERE id IN (@fPlanning, @fArts) AND ISJSON(config_json) = 1;
  UPDATE dbo.process_form_field
     SET config_json = JSON_MODIFY(config_json, '$.prefill', JSON_QUERY(N'{"from":"Productos de la orden de compra","copy":["articulo"]}'))
   WHERE id IN (@fTechnical, @fPlant) AND ISJSON(config_json) = 1;
  UPDATE dbo.process_form_field
     SET config_json = JSON_MODIFY(config_json, '$.prefill', JSON_QUERY(N'{"from":"[Planeación] Inventario de materiales","copy":["articulo","material"],"where":{"column":"falta_material","equals":true}}'))
   WHERE id = @fPurchases AND ISJSON(config_json) = 1;

  /* 7. The Compras task only starts when Planeación answers «Sí» to «¿Requiere compra de material?». */
  DECLARE @tPurchases INT = (SELECT TOP 1 id FROM dbo.task_process_category WHERE id_process_category = @pc AND task LIKE N'Compras%' AND active = 1);
  DECLARE @oYes INT = (SELECT TOP 1 id FROM dbo.process_form_field_option WHERE id_form_field = @fNeedsPurchase AND option_label = N'Sí');
  IF @tPurchases IS NOT NULL AND @oYes IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM dbo.task_condition_option WHERE id_task = @tPurchases AND id_option = @oYes)
    INSERT INTO dbo.task_condition_option (id_task, id_option) VALUES (@tPurchases, @oYes);

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
