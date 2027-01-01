/*
  MANUAL RELEASE (PRODUCTION) - Sales workflows per company, same as KRONOSDB_PRUEBAS on 2026-12-09.
  Requested by Nicolas Rojas (project 12). Run ONLY with the authorization of Nicolas Rivera or Cristian Baldion,
  after a COPY_ONLY backup. The script stops in any database other than KRONOSDB.

  WHAT IT DOES (idempotent; it only creates rows and fills empty pointers; it never deletes):
    1. Authorization types "Ventas · Precios", "Ventas · Extracupo direccion comercial" and
       "Ventas · Extracupo direccion administrativa" (if missing).
    2. Per company in @companies: category "Ventas", and the processes of the testing database:
       - "Oferta de venta" (9 tasks): evaluate rules -> [price] AP, authorize prices, re-evaluate credit ->
         [credit] AE, commercial direction, AEDA, administrative direction -> create the order in SAP.
         Conditional on the form field "Resultado de la evaluación de venta" (options "Excede cupo" and
         "Requiere autorización de precio").
       - "Pedido directo de venta" (1 task: create the order in SAP), only where @companies.direct_order = 1.
         There the "Oferta de venta" process is created INACTIVE (as in testing: Meditrack and Kelab sell direct).
       - "Actualización de lista de precios" (2 tasks: authorize prices -> apply prices in SAP).
    3. dbo.sales_company_config per company with the testing values (price and credit rules, editable
       description, default price list, PO required, default warehouse) and the three process pointers.
       Existing rows: only NULL pointers are filled; the rules are updated to the testing values.
    4. Approvers (@approvers): users of each authorization task and of its authorization type.
       The script STOPS if an approver is empty or does not exist. It carries the same approvers as testing.

  Tables required: 2026-10-30-ventas-autorizacion-PROD, 2026-11-09-ventas-config-empresa-PROD,
  2026-11-27-sales-price-lists-PROD.
  ROLLBACK: prisma/manual/2026-12-09-sales-flows-rollback.sql
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB'
  THROW 51600, N'Unexpected database: this script is only for KRONOSDB (production). Nothing was changed.', 1;
IF OBJECT_ID(N'dbo.sales_company_config', N'U') IS NULL
   OR COL_LENGTH(N'dbo.sales_company_config', N'id_process_category_oferta') IS NULL
   OR COL_LENGTH(N'dbo.sales_company_config', N'id_process_category_directa') IS NULL
   OR COL_LENGTH(N'dbo.sales_company_config', N'id_process_category_price_list') IS NULL
  THROW 51601, N'Missing sales tables or columns: run the previous sales PROD scripts first. Nothing was changed.', 1;

/* ---------------------------------------------------------------- PARAMETERS (review before running) */
-- Companies and their options (values of KRONOSDB_PRUEBAS on 2026-12-09).
DECLARE @companies TABLE (
  id_company INT PRIMARY KEY, direct_order BIT, editable_description BIT, price_list_default INT NULL, default_warehouse NVARCHAR(8) NULL
);
INSERT INTO @companies VALUES
  (1, 0, 0, NULL, NULL),   -- FARMALOGICA
  (2, 0, 0, NULL, NULL),   -- LABORATORIOS RYAN
  (3, 0, 1, 32,   NULL),   -- ONELATAMPHARMA (price list 32 when the customer has none)
  (6, 1, 1, NULL, NULL),   -- MEDITRACK (direct order only)
  (7, 0, 0, NULL, NULL),   -- ABAMIA
  (8, 0, 0, NULL, NULL),   -- GSS
  (9, 1, 1, NULL, N'0101');-- KELAB (direct order only, warehouse 0101)

-- Approvers per company and stage: prices = "Autorizar precios" of the offer, price_list = "Autorizar precios" of the
-- price list process, commercial = "Autorizar extracupo · Dirección comercial",
-- administrative = "Autorizar extracupo · Dirección administrativa", owner = person in charge of the processes.
-- One row per approver (several rows = several approvers). Empty emails stop the script.
-- Values: the same approvers as KRONOSDB_PRUEBAS on 2026-12-09. Change them here or later in the process admin.
DECLARE @r NVARCHAR(320) = N'nicolas.rivera@gsslatam.com', @v NVARCHAR(320) = N'viviana.gaitan@farmalogica.com',
        @j NVARCHAR(320) = N'nicolas.rojas@gsslatam.com';
DECLARE @approvers TABLE (id_company INT, stage NVARCHAR(20), email NVARCHAR(320));
INSERT INTO @approvers VALUES
  (1, N'owner', @r), (1, N'prices', @v), (1, N'price_list', @r), (1, N'commercial', @r), (1, N'administrative', @r),
  (2, N'owner', @r), (2, N'prices', @v), (2, N'price_list', @r), (2, N'commercial', @r), (2, N'administrative', @r),
  (3, N'owner', @r), (3, N'prices', @j), (3, N'price_list', @r), (3, N'commercial', @j), (3, N'administrative', @j),
  (6, N'owner', @r), (6, N'prices', @r), (6, N'price_list', @r), (6, N'commercial', @r), (6, N'administrative', @r),
  (7, N'owner', @r), (7, N'prices', @r), (7, N'price_list', @r), (7, N'commercial', @r), (7, N'administrative', @r),
  (8, N'owner', @r), (8, N'prices', @r), (8, N'price_list', @r), (8, N'commercial', @r), (8, N'administrative', @r),
  (9, N'owner', @r), (9, N'prices', @r), (9, N'price_list', @r), (9, N'commercial', @r), (9, N'administrative', @r);

/* ---------------------------------------------------------------- CHECKS (before any change) */
IF EXISTS (SELECT 1 FROM @approvers WHERE LTRIM(RTRIM(email)) = N'')
  THROW 51602, N'There are empty approvers in @approvers. Fill them before running. Nothing was changed.', 1;
IF EXISTS (SELECT 1 FROM @companies c WHERE NOT EXISTS (SELECT 1 FROM @approvers a WHERE a.id_company = c.id_company AND a.stage = N'owner')
                                       OR NOT EXISTS (SELECT 1 FROM @approvers a WHERE a.id_company = c.id_company AND a.stage = N'prices')
                                       OR NOT EXISTS (SELECT 1 FROM @approvers a WHERE a.id_company = c.id_company AND a.stage = N'price_list')
                                       OR NOT EXISTS (SELECT 1 FROM @approvers a WHERE a.id_company = c.id_company AND a.stage = N'commercial')
                                       OR NOT EXISTS (SELECT 1 FROM @approvers a WHERE a.id_company = c.id_company AND a.stage = N'administrative'))
  THROW 51603, N'Every company needs owner, prices, price_list, commercial and administrative approvers. Nothing was changed.', 1;
IF EXISTS (SELECT 1 FROM @approvers a WHERE NOT EXISTS (SELECT 1 FROM dbo.[user] u WHERE u.email = a.email))
BEGIN
  SELECT a.id_company, a.stage, a.email AS missing_user FROM @approvers a WHERE NOT EXISTS (SELECT 1 FROM dbo.[user] u WHERE u.email = a.email);
  THROW 51604, N'Some approvers do not exist in dbo.[user] (see the list above). Nothing was changed.', 1;
END
IF EXISTS (SELECT 1 FROM @companies c WHERE NOT EXISTS (SELECT 1 FROM dbo.company co WHERE co.id_company = c.id_company))
  THROW 51605, N'Some companies in @companies do not exist. Nothing was changed.', 1;

SELECT N'BEFORE' AS moment, s.id_company, s.activo, s.valida_precio, s.id_process_category_oferta, s.id_process_category_directa, s.id_process_category_price_list
FROM dbo.sales_company_config s WHERE s.id_company IN (SELECT id_company FROM @companies);

/* ---------------------------------------------------------------- CHANGES (one transaction) */
BEGIN TRY
  BEGIN TRAN;

  DECLARE @priceType INT = (SELECT id FROM dbo.types_authorization WHERE type_authorization = N'Ventas · Precios');
  IF @priceType IS NULL BEGIN INSERT INTO dbo.types_authorization (type_authorization) VALUES (N'Ventas · Precios'); SET @priceType = SCOPE_IDENTITY(); END
  DECLARE @commercialType INT = (SELECT id FROM dbo.types_authorization WHERE type_authorization = N'Ventas · Extracupo dirección comercial');
  IF @commercialType IS NULL BEGIN INSERT INTO dbo.types_authorization (type_authorization) VALUES (N'Ventas · Extracupo dirección comercial'); SET @commercialType = SCOPE_IDENTITY(); END
  DECLARE @adminType INT = (SELECT id FROM dbo.types_authorization WHERE type_authorization = N'Ventas · Extracupo dirección administrativa');
  IF @adminType IS NULL BEGIN INSERT INTO dbo.types_authorization (type_authorization) VALUES (N'Ventas · Extracupo dirección administrativa'); SET @adminType = SCOPE_IDENTITY(); END

  DECLARE @company INT = (SELECT MIN(id_company) FROM @companies);
  WHILE @company IS NOT NULL
  BEGIN
    DECLARE @directOrder BIT, @editable BIT, @priceList INT, @warehouse NVARCHAR(8);
    SELECT @directOrder = direct_order, @editable = editable_description, @priceList = price_list_default, @warehouse = default_warehouse
    FROM @companies WHERE id_company = @company;
    DECLARE @owner NVARCHAR(255) = (SELECT TOP 1 u.id FROM @approvers a JOIN dbo.[user] u ON u.email = a.email WHERE a.id_company = @company AND a.stage = N'owner');

    -- Category "Ventas" of the company.
    DECLARE @cat INT = (SELECT TOP 1 cr.id FROM dbo.category_request cr JOIN dbo.company_category_request ccr ON ccr.id_category_request = cr.id
                        WHERE ccr.id_company = @company AND cr.category = N'Ventas' ORDER BY cr.id);
    IF @cat IS NULL
    BEGIN
      INSERT INTO dbo.category_request (category, active) VALUES (N'Ventas', 1);
      SET @cat = SCOPE_IDENTITY();
      INSERT INTO dbo.company_category_request (id_category_request, id_company) VALUES (@cat, @company);
      INSERT INTO dbo.user_category_request_general (id_category, id_user) VALUES (@cat, @owner);
    END

    /* ---- "Oferta de venta" */
    DECLARE @offer INT = (SELECT TOP 1 id FROM dbo.process_category WHERE id_category_request = @cat AND process = N'Oferta de venta' ORDER BY id);
    IF @offer IS NULL
    BEGIN
      INSERT INTO dbo.process_category (process, id_category_request, assigned, description, active, id_status, cost_center, is_external)
      VALUES (N'Oferta de venta', @cat, @owner,
              N'Oferta de venta en SAP (cotización + borrador de pedido). Se diligencia en el formulario de Ventas; el flujo evalúa precio y cupo, pide las autorizaciones y crea el pedido.',
              CASE WHEN @directOrder = 1 THEN 0 ELSE 1 END, 6, NULL, 0);
      SET @offer = SCOPE_IDENTITY();
      INSERT INTO dbo.user_process_category_request_general (id_process_category, id_user) VALUES (@offer, @owner);

      DECLARE @field INT;
      INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, config_json, editable)
      VALUES (@offer, N'Resultado de la evaluación de venta', N'select', 0, 1, 99, N'{"system":true}', 0);
      SET @field = SCOPE_IDENTITY();
      DECLARE @optCredit INT, @optPrice INT;
      INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@field, N'Excede cupo', 1, 1); SET @optCredit = SCOPE_IDENTITY();
      INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@field, N'Requiere autorización de precio', 1, 2); SET @optPrice = SCOPE_IDENTITY();

      DECLARE @t0 INT, @t1 INT, @t2 INT, @t3 INT, @t4 INT, @t5 INT, @t6 INT, @t7 INT, @t8 INT;
      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
      VALUES (N'Evaluar reglas de venta (precio y cupo)', @offer, 1, 0, NULL, 1, 0, 0, NULL, NULL, N'sap_executor', 0); SET @t0 = SCOPE_IDENTITY();
      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
      VALUES (N'Pasar a En autorización de precios', @offer, 1, 0, NULL, 1, 1, 0, NULL, NULL, N'sap_executor', 0); SET @t1 = SCOPE_IDENTITY();
      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
      VALUES (N'Autorizar precios', @offer, 1, 0, NULL, 1, 2, 1, @priceType, NULL, N'authorization', 0); SET @t2 = SCOPE_IDENTITY();
      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
      VALUES (N'Revaluar cupo', @offer, 1, 0, NULL, 1, 3, 0, NULL, NULL, N'sap_executor', 0); SET @t3 = SCOPE_IDENTITY();
      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
      VALUES (N'Pasar a En autorización de extracupo', @offer, 1, 0, NULL, 1, 4, 0, NULL, NULL, N'sap_executor', 0); SET @t4 = SCOPE_IDENTITY();
      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
      VALUES (N'Autorizar extracupo · Dirección comercial', @offer, 1, 0, NULL, 1, 5, 1, @commercialType, NULL, N'authorization', 0); SET @t5 = SCOPE_IDENTITY();
      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
      VALUES (N'Pasar a En autorización por dirección administrativa', @offer, 1, 0, NULL, 1, 6, 0, NULL, NULL, N'sap_executor', 0); SET @t6 = SCOPE_IDENTITY();
      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
      VALUES (N'Autorizar extracupo · Dirección administrativa', @offer, 1, 0, NULL, 1, 7, 1, @adminType, NULL, N'authorization', 0); SET @t7 = SCOPE_IDENTITY();
      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
      VALUES (N'Crear pedido de venta en SAP', @offer, 1, 0, NULL, 1, 8, 0, NULL, NULL, N'sap_executor', 1); SET @t8 = SCOPE_IDENTITY();

      INSERT INTO dbo.task_sap_action (id_task, trigger_event, action_key, mapping, display_order, active) VALUES
        (@t0, N'on_execute', N'sales.evaluate_rules', NULL, 1, 1),
        (@t1, N'on_execute', N'sales.state_ap', NULL, 1, 1),
        (@t2, N'on_reject', N'sales.state_rejected', NULL, 1, 1),
        (@t3, N'on_execute', N'sales.reevaluate_credit', NULL, 1, 1),
        (@t4, N'on_execute', N'sales.state_ae', NULL, 1, 1),
        (@t5, N'on_reject', N'sales.state_rejected', NULL, 1, 1),
        (@t6, N'on_execute', N'sales.state_aeda', NULL, 1, 1),
        (@t7, N'on_reject', N'sales.state_rejected', NULL, 1, 1),
        (@t8, N'on_execute', N'sales.create_order', NULL, 1, 1);
      INSERT INTO dbo.task_condition_option (id_task, id_option) VALUES
        (@t1, @optPrice), (@t2, @optPrice), (@t3, @optPrice),
        (@t4, @optCredit), (@t5, @optCredit), (@t6, @optCredit), (@t7, @optCredit);
      INSERT INTO dbo.user_task_request_general (id_task, id_user)
        SELECT @t2, u.id FROM @approvers a JOIN dbo.[user] u ON u.email = a.email WHERE a.id_company = @company AND a.stage = N'prices'
        UNION SELECT @t5, u.id FROM @approvers a JOIN dbo.[user] u ON u.email = a.email WHERE a.id_company = @company AND a.stage = N'commercial'
        UNION SELECT @t7, u.id FROM @approvers a JOIN dbo.[user] u ON u.email = a.email WHERE a.id_company = @company AND a.stage = N'administrative';
    END

    /* ---- "Pedido directo de venta" (direct order companies only) */
    DECLARE @direct INT = NULL;
    IF @directOrder = 1
    BEGIN
      SET @direct = (SELECT TOP 1 id FROM dbo.process_category WHERE id_category_request = @cat AND process = N'Pedido directo de venta' ORDER BY id);
      IF @direct IS NULL
      BEGIN
        INSERT INTO dbo.process_category (process, id_category_request, assigned, description, active, id_status, cost_center, is_external)
        VALUES (N'Pedido directo de venta', @cat, @owner,
                N'Pedido de venta directo en SAP, sin autorizaciones de precio ni de cupo (como Meditrack y Kelab en SAPSEND). Se crea desde el formulario de Ventas.',
                1, 6, NULL, 0);
        SET @direct = SCOPE_IDENTITY();
        INSERT INTO dbo.user_process_category_request_general (id_process_category, id_user) VALUES (@direct, @owner);
        DECLARE @td INT;
        INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
        VALUES (N'Crear pedido de venta en SAP', @direct, 1, 0, NULL, 1, 0, 0, NULL, NULL, N'sap_executor', 1); SET @td = SCOPE_IDENTITY();
        INSERT INTO dbo.task_sap_action (id_task, trigger_event, action_key, mapping, display_order, active) VALUES (@td, N'on_execute', N'sales.create_order', NULL, 1, 1);
      END
    END

    /* ---- "Actualización de lista de precios" */
    DECLARE @prices INT = (SELECT TOP 1 id FROM dbo.process_category WHERE id_category_request = @cat AND process = N'Actualización de lista de precios' ORDER BY id);
    IF @prices IS NULL
    BEGIN
      INSERT INTO dbo.process_category (process, id_category_request, assigned, description, active, id_status, cost_center, is_external)
      VALUES (N'Actualización de lista de precios', @cat, @owner,
              N'Precios renegociados con un cliente: se piden aquí, se autorizan y una Tarea SAP los deja en la lista del cliente (o como precio especial si su lista es compartida).',
              1, 6, NULL, 0);
      SET @prices = SCOPE_IDENTITY();
      INSERT INTO dbo.user_process_category_request_general (id_process_category, id_user) VALUES (@prices, @owner);
      DECLARE @tp0 INT, @tp1 INT;
      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
      VALUES (N'Autorizar precios', @prices, 1, 0, NULL, 1, 0, 1, @priceType, NULL, N'authorization', 0); SET @tp0 = SCOPE_IDENTITY();
      INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
      VALUES (N'Aplicar precios en SAP', @prices, 1, 0, NULL, 1, 1, 0, NULL, NULL, N'sap_executor', 1); SET @tp1 = SCOPE_IDENTITY();
      INSERT INTO dbo.task_sap_action (id_task, trigger_event, action_key, mapping, display_order, active) VALUES (@tp1, N'on_execute', N'prices.apply', NULL, 1, 1);
      INSERT INTO dbo.user_task_request_general (id_task, id_user)
        SELECT @tp0, u.id FROM @approvers a JOIN dbo.[user] u ON u.email = a.email WHERE a.id_company = @company AND a.stage = N'price_list';
    END

    /* ---- Approvers in the pool of each authorization type */
    INSERT INTO dbo.user_types_authorization (type_authorization, id_user)
      SELECT DISTINCT x.type_id, u.id
      FROM @approvers a
      JOIN dbo.[user] u ON u.email = a.email
      JOIN (VALUES (N'prices', @priceType), (N'price_list', @priceType), (N'commercial', @commercialType), (N'administrative', @adminType)) AS x(stage, type_id) ON x.stage = a.stage
      WHERE a.id_company = @company
        AND NOT EXISTS (SELECT 1 FROM dbo.user_types_authorization ut WHERE ut.id_user = u.id AND ut.type_authorization = x.type_id);

    /* ---- Company configuration (testing values) */
    IF NOT EXISTS (SELECT 1 FROM dbo.sales_company_config WHERE id_company = @company)
      INSERT INTO dbo.sales_company_config (id_company, activo, valida_precio, precio_solo_si_menor, tolerancia_precio, pct_tolerancia_cupo, estados_suma_cupo, default_currency)
      VALUES (@company, 1, 1, 0, 0, 20, N'AE,AEDA', N'COP');
    -- The price check is switched on only when the linked offer process has the price authorization task
    -- (an older offer process without it, as OLP production on 2026-12-09, keeps its current value).
    DECLARE @linkedOffer INT = (SELECT ISNULL(id_process_category_oferta, @offer) FROM dbo.sales_company_config WHERE id_company = @company);
    DECLARE @hasPriceTask BIT = CASE WHEN EXISTS (SELECT 1 FROM dbo.task_process_category t WHERE t.id_process_category = @linkedOffer
                                                   AND t.type_authorization = @priceType AND t.active = 1) THEN 1 ELSE 0 END;
    UPDATE dbo.sales_company_config SET
      activo = 1, valida_precio = CASE WHEN @hasPriceTask = 1 THEN 1 ELSE valida_precio END, precio_solo_si_menor = 0, tolerancia_precio = 0, pct_tolerancia_cupo = 20, estados_suma_cupo = N'AE,AEDA',
      default_currency = ISNULL(default_currency, N'COP'),
      descripcion_editable = @editable, exige_oc = 1,
      id_price_list_default = ISNULL(id_price_list_default, @priceList),
      default_warehouse = ISNULL(default_warehouse, @warehouse),
      id_process_category_oferta = ISNULL(id_process_category_oferta, @offer),
      id_process_category_directa = CASE WHEN @directOrder = 1 THEN ISNULL(id_process_category_directa, @direct) ELSE id_process_category_directa END,
      id_process_category_price_list = ISNULL(id_process_category_price_list, @prices)
    WHERE id_company = @company;

    SET @company = (SELECT MIN(id_company) FROM @companies WHERE id_company > @company);
  END

  -- Validation: every company has its offer and price list processes; direct order companies also their direct process.
  IF EXISTS (SELECT 1 FROM @companies c JOIN dbo.sales_company_config s ON s.id_company = c.id_company
             WHERE s.id_process_category_oferta IS NULL OR s.id_process_category_price_list IS NULL
                OR (c.direct_order = 1 AND s.id_process_category_directa IS NULL))
  BEGIN
    ROLLBACK TRAN;
    THROW 51606, N'Validation failed: some company has no workflow. Rolled back.', 1;
  END

  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT N'AFTER' AS moment, s.id_company, s.activo, s.valida_precio, s.descripcion_editable, s.id_price_list_default, s.default_warehouse,
       s.id_process_category_oferta, (SELECT COUNT(*) FROM dbo.task_process_category t WHERE t.id_process_category = s.id_process_category_oferta) AS offer_tasks,
       s.id_process_category_directa, s.id_process_category_price_list
FROM dbo.sales_company_config s WHERE s.id_company IN (SELECT id_company FROM @companies) ORDER BY s.id_company;
