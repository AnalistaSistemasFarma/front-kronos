-- Export purchase order clarification workflow (form GCV-04-FR-015), id_company 1, on KRONOSDB.
-- Additive and idempotent: does nothing when the process already exists.
-- Rollback: 2026-12-23-export-order-clarification-rollback.sql
-- Initial request: order header, product table and the customer order attachment.
-- Sequential tasks:
--   0 Planning: review material inventory
--   1 Artwork: authorize depletion or new version (authorization)
--   2 Purchasing: material purchase request (only when planning asks for a purchase)
--   3 Technical direction: product conditions (authorization)
--   4 Plant: packaging (authorization)
--   5 Quality assurance: certificates (authorization)
--   6 Export sales: closing (closes the request)
-- PROD: every assignee must exist; otherwise the script aborts without changes. Take a backup first.
SET XACT_ABORT ON; SET NOCOUNT ON;
IF DB_NAME() <> N'KRONOSDB' THROW 50101, N'ABORT: database is not KRONOSDB', 1;
DECLARE @company INT = 1;
DECLARE @fallback BIT = 0;
DECLARE @owner   NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'nicolas.rivera@gsslatam.com');
DECLARE @coOwner NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'juan.fonseca@gsslatam.com');
DECLARE @qa      NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'qa.sgc@gsslatam.com');
IF @owner IS NULL THROW 50102, N'ABORT: process owner user not found', 1;
IF @fallback = 1 AND @qa IS NULL THROW 50103, N'ABORT: QA user not found', 1;

DECLARE @exportSales NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'carol.montoya@farmalogica.com');
DECLARE @planning    NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'alberto.serrano@farmalogica.com');
DECLARE @artwork     NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'wendy.lopez@gsslatam.com');
DECLARE @purchasing  NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'diana.beltran@gsslatam.com');
DECLARE @technical   NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'sonia.cristancho@gsslatam.com');
DECLARE @plant       NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'amanda.casiano@farmalogica.com');
DECLARE @quality     NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'adriana.cardenas@farmalogica.com');
IF @fallback = 0 AND (@exportSales IS NULL OR @planning IS NULL OR @artwork IS NULL OR @purchasing IS NULL OR @technical IS NULL OR @plant IS NULL OR @quality IS NULL)
  THROW 50104, N'ABORT: at least one assignee is missing in this database', 1;
-- With @fallback = 1 (test database), missing assignees are replaced by the QA user.
IF @fallback = 1
BEGIN
  SET @exportSales = ISNULL(@exportSales, @qa); SET @planning = ISNULL(@planning, @qa); SET @artwork = ISNULL(@artwork, @qa);
  SET @purchasing = ISNULL(@purchasing, @qa); SET @technical = ISNULL(@technical, @qa); SET @plant = ISNULL(@plant, @qa);
  SET @quality = ISNULL(@quality, @qa);
END

IF EXISTS (SELECT 1 FROM dbo.process_category WHERE process = 'Aclaración de la orden de compra - Exportaciones')
BEGIN
  PRINT N'Process already exists: nothing to do.';
  SELECT id AS process_id FROM dbo.process_category WHERE process = 'Aclaración de la orden de compra - Exportaciones';
  RETURN;
END

BEGIN TRAN;
-- Company access for the assignees (only when missing).
INSERT INTO dbo.company_user (id_company, id_user)
SELECT @company, x.id FROM (VALUES (@exportSales), (@planning), (@artwork), (@purchasing), (@technical), (@plant), (@quality)) x(id)
WHERE x.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.company_user cu WHERE cu.id_user = x.id AND cu.id_company = @company)
GROUP BY x.id;

-- Request category.
DECLARE @cat INT;
INSERT INTO dbo.category_request (category, active) VALUES (N'Comercial exterior', 1);
SET @cat = SCOPE_IDENTITY();
INSERT INTO dbo.company_category_request (id_category_request, id_company) VALUES (@cat, @company);
INSERT INTO dbo.user_category_request_general (id_category, id_user) VALUES (@cat, @owner);

-- Process.
DECLARE @proc INT;
INSERT INTO dbo.process_category (process, id_category_request, assigned, description, active, id_status, cost_center, is_external, consecutive_prefix)
VALUES ('Aclaración de la orden de compra - Exportaciones', @cat, @exportSales,
        N'Una solicitud por cada orden de compra del cliente del exterior (formato GCV-04-FR-015). Comercial exterior crea la solicitud con la OC y los productos; Planeación, Artes, Compras, Dirección Técnica, Planta y Garantía de Calidad diligencian su parte y autorizan.',
        1, 6, NULL, 0, N'ACL');
SET @proc = SCOPE_IDENTITY();
INSERT INTO dbo.user_process_category_request_general (id_process_category, id_user)
SELECT @proc, x.id FROM (VALUES (@owner), (@coOwner)) x(id) WHERE x.id IS NOT NULL;

-- Form fields. Table columns: {"columns":[{key,label,type,required,options?}]}.
DECLARE @markingOptions NVARCHAR(MAX) = N'["Numérico (MM/AAAA)","Alfanumérico (MMM/AAAA)","Especial (ver observaciones)"]';
DECLARE @materialOptions NVARCHAR(MAX) = N'["Etiqueta","Inserto","Plegadiza"]';
DECLARE @fCountry INT, @fIncoterm INT, @fPurchase INT, @fAccept INT;
INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, editable, active, display_order, config_json) VALUES
 (@proc, N'No. orden de compra del cliente', N'text', 1, 0, 1, 0, NULL),
 (@proc, N'Cliente', N'sap_business_partners', 1, 0, 1, 1, NULL),
 (@proc, N'Fecha de la orden de compra', N'date', 1, 0, 1, 2, NULL),
 (@proc, N'Fecha requerida para despacho (vacía = inmediato)', N'date', 0, 1, 1, 3, NULL),
 (@proc, N'Lugar de entrega (puerto o aeropuerto)', N'text', 1, 1, 1, 4, NULL);
INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, editable, active, display_order, config_json)
 VALUES (@proc, N'Incoterm', N'select', 1, 1, 1, 5, NULL); SET @fIncoterm = SCOPE_IDENTITY();
INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, editable, active, display_order, config_json)
 VALUES (@proc, N'País', N'select', 1, 1, 1, 6, NULL); SET @fCountry = SCOPE_IDENTITY();
INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, editable, active, display_order, config_json) VALUES
 (@proc, N'Productos de la orden de compra', N'table', 1, 1, 1, 7,
  N'{"columns":[{"key":"articulo","label":"Artículo (SAP)","type":"sap_items","required":true},{"key":"cantidad","label":"Cantidad (unidades primarias)","type":"number","required":true},{"key":"presentacion","label":"Presentación","type":"text","required":true},{"key":"marcacion_etiqueta","label":"Marcación especial etiqueta","type":"select","required":true,"options":' + @markingOptions + N'},{"key":"marcacion_plegadiza","label":"Marcación especial plegadiza","type":"select","required":true,"options":' + @markingOptions + N'},{"key":"tipo_venta","label":"Tipo de venta","type":"select","required":true,"options":["Presupuesto","Licitación","Oportunidad","Privado","Reposición por daño logístico","Reposición de material"]},{"key":"licitacion","label":"No. de licitación (si aplica)","type":"text","required":false},{"key":"titular","label":"Titular del registro sanitario","type":"text","required":true},{"key":"requisitos","label":"Requisitos adicionales","type":"select","required":true,"options":["N.A","Sello de seguridad","Data Matrix + sello de seguridad"]},{"key":"muestras","label":"Muestras adicionales","type":"text","required":false}]}'),
 (@proc, N'Observaciones de Comercial exterior', N'text', 0, 1, 1, 8, NULL),
 (@proc, N'[Planeación] Inventario de materiales', N'table', 0, 1, 1, 9,
  N'{"columns":[{"key":"articulo","label":"Artículo (SAP)","type":"sap_items","required":true},{"key":"material","label":"Material","type":"select","required":true,"options":' + @materialOptions + N'},{"key":"inv1_cantidad","label":"Inventario disponible 1: cantidad","type":"number","required":false},{"key":"inv1_version","label":"Inventario disponible 1: versión","type":"text","required":false},{"key":"inv2_cantidad","label":"Inventario disponible 2: cantidad","type":"number","required":false},{"key":"inv2_version","label":"Inventario disponible 2: versión","type":"text","required":false}]}');
INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, editable, active, display_order, config_json)
 VALUES (@proc, N'[Planeación] ¿Requiere compra de material?', N'select', 0, 1, 1, 10, NULL); SET @fPurchase = SCOPE_IDENTITY();
INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, editable, active, display_order, config_json) VALUES
 (@proc, N'[Artes] Autorización de agotamiento o versión', N'table', 0, 1, 1, 11,
  N'{"columns":[{"key":"articulo","label":"Artículo (SAP)","type":"sap_items","required":true},{"key":"material","label":"Material","type":"select","required":true,"options":' + @materialOptions + N'},{"key":"version_aprobada","label":"Versión aprobada para agotamiento","type":"text","required":false},{"key":"fecha_limite","label":"Fecha límite de agotamiento","type":"date","required":false},{"key":"version_nueva","label":"Versión nueva (si no se autoriza)","type":"text","required":false}]}'),
 (@proc, N'[Compras] Compra de material', N'table', 0, 1, 1, 12,
  N'{"columns":[{"key":"articulo","label":"Artículo (SAP)","type":"sap_items","required":true},{"key":"material","label":"Material","type":"select","required":true,"options":' + @materialOptions + N'},{"key":"solicitud_compra","label":"No. solicitud de compra","type":"text","required":true},{"key":"fecha_entrega","label":"Fecha estimada de entrega del material","type":"date","required":true}]}'),
 (@proc, N'[Dirección Técnica] Condiciones del producto', N'table', 0, 1, 1, 13,
  N'{"columns":[{"key":"articulo","label":"Artículo (SAP)","type":"sap_items","required":true},{"key":"registro","label":"Registro sanitario","type":"text","required":true},{"key":"vida_util","label":"Vida útil aprobada","type":"text","required":true},{"key":"fabricante","label":"Fabricante","type":"text","required":false},{"key":"marcacion_etiqueta","label":"Marcación vida útil y lote (etiqueta)","type":"text","required":true},{"key":"marcacion_plegadiza","label":"Marcación vida útil y lote (plegadiza)","type":"text","required":true}]}'),
 (@proc, N'[Dirección Técnica] Observaciones', N'text', 0, 1, 1, 14, NULL),
 (@proc, N'[Planta] Acondicionamiento', N'table', 0, 1, 1, 15,
  N'{"columns":[{"key":"articulo","label":"Artículo (SAP)","type":"sap_items","required":true},{"key":"aprueba_marcacion","label":"¿Aprueba la marcación?","type":"yesno","required":true},{"key":"propuesta","label":"Propuesta de marcación (si no aprueba)","type":"text","required":false},{"key":"fecha_calidad","label":"Fecha de entrega a calidad","type":"date","required":true},{"key":"lote","label":"Lote","type":"text","required":true},{"key":"muestras","label":"Cantidad de muestras","type":"number","required":false},{"key":"vencimiento","label":"Fecha de vencimiento","type":"date","required":true}]}'),
 (@proc, N'[Planta] Observaciones', N'text', 0, 1, 1, 16, NULL),
 (@proc, N'[Garantía de Calidad] Fecha de liberación', N'date', 0, 1, 1, 17, NULL),
 (@proc, N'[Garantía de Calidad] Fecha de certificados', N'date', 0, 1, 1, 18, NULL),
 (@proc, N'[Garantía de Calidad] Observaciones', N'text', 0, 1, 1, 19, NULL);
INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, editable, active, display_order, config_json)
 VALUES (@proc, N'[Comercial exterior] ¿Acepta la propuesta de marcación de Planta?', N'select', 0, 1, 1, 20, NULL); SET @fAccept = SCOPE_IDENTITY();

INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES
 (@fIncoterm, N'CIP', 1, 1), (@fIncoterm, N'CIF', 1, 2), (@fIncoterm, N'FCA', 1, 3), (@fIncoterm, N'EXW', 1, 4), (@fIncoterm, N'FOB', 1, 5), (@fIncoterm, N'DAP', 1, 6),
 (@fCountry, N'Bolivia', 1, 1), (@fCountry, N'Chile', 1, 2), (@fCountry, N'Ecuador', 1, 3), (@fCountry, N'El Salvador', 1, 4), (@fCountry, N'Estados Unidos', 1, 5),
 (@fCountry, N'Guatemala', 1, 6), (@fCountry, N'Honduras', 1, 7), (@fCountry, N'México', 1, 8), (@fCountry, N'Nicaragua', 1, 9), (@fCountry, N'Panamá', 1, 10),
 (@fCountry, N'Perú', 1, 11), (@fCountry, N'Venezuela', 1, 12), (@fCountry, N'Otro', 1, 13),
 (@fAccept, N'Sí', 1, 1), (@fAccept, N'No', 1, 2), (@fAccept, N'No aplica', 1, 3);
DECLARE @optPurchaseYes INT;
INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@fPurchase, N'Sí', 1, 1); SET @optPurchaseYes = SCOPE_IDENTITY();
INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@fPurchase, N'No', 1, 2);

-- Required attachment.
INSERT INTO dbo.file_process_category (id_process_category, file_label, required, active, display_order)
VALUES (@proc, N'Orden de compra del cliente', 1, 1, 0);

-- Authorization types and their approvers.
DECLARE @authArtwork INT, @authTechnical INT, @authPlant INT, @authQuality INT;
INSERT INTO dbo.types_authorization (type_authorization) VALUES (N'Aclaraciones exterior · Artes'); SET @authArtwork = SCOPE_IDENTITY();
INSERT INTO dbo.types_authorization (type_authorization) VALUES (N'Aclaraciones exterior · Dirección Técnica'); SET @authTechnical = SCOPE_IDENTITY();
INSERT INTO dbo.types_authorization (type_authorization) VALUES (N'Aclaraciones exterior · Planta'); SET @authPlant = SCOPE_IDENTITY();
INSERT INTO dbo.types_authorization (type_authorization) VALUES (N'Aclaraciones exterior · Garantía de Calidad'); SET @authQuality = SCOPE_IDENTITY();
INSERT INTO dbo.user_types_authorization (type_authorization, id_user) VALUES (@authArtwork, @artwork), (@authTechnical, @technical), (@authPlant, @plant), (@authQuality, @quality);

-- Tasks.
DECLARE @t0 INT, @t1 INT, @t2 INT, @t3 INT, @t4 INT, @t5 INT, @t6 INT;
INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
VALUES (N'Planeación · Revisar inventario de materiales', @proc, 1, 0, NULL, 1, 0, 0, NULL, NULL, N'normal', 0); SET @t0 = SCOPE_IDENTITY();
INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
VALUES (N'Artes · Autorizar agotamiento o versión de material', @proc, 1, 0, NULL, 1, 1, 1, @authArtwork, NULL, N'authorization', 0); SET @t1 = SCOPE_IDENTITY();
INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
VALUES (N'Compras · Solicitud de compra de material', @proc, 1, 0, NULL, 1, 2, 0, NULL, NULL, N'normal', 0); SET @t2 = SCOPE_IDENTITY();
INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
VALUES (N'Dirección Técnica · Condiciones del producto', @proc, 1, 0, NULL, 1, 3, 1, @authTechnical, NULL, N'authorization', 0); SET @t3 = SCOPE_IDENTITY();
INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
VALUES (N'Planta · Acondicionamiento (marcación, lote y vencimiento)', @proc, 1, 0, NULL, 1, 4, 1, @authPlant, NULL, N'authorization', 0); SET @t4 = SCOPE_IDENTITY();
INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
VALUES (N'Garantía de Calidad · Certificados', @proc, 1, 0, NULL, 1, 5, 1, @authQuality, NULL, N'authorization', 0); SET @t5 = SCOPE_IDENTITY();
INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
VALUES (N'Comercial exterior · Cierre de la aclaración', @proc, 1, 0, NULL, 1, 6, 0, NULL, NULL, N'normal', 1); SET @t6 = SCOPE_IDENTITY();

INSERT INTO dbo.task_condition_option (id_task, id_option) VALUES (@t2, @optPurchaseYes);

INSERT INTO dbo.user_task_request_general (id_task, id_user) VALUES
 (@t0, @planning), (@t1, @artwork), (@t2, @purchasing), (@t3, @technical), (@t4, @plant), (@t5, @quality), (@t6, @exportSales);
COMMIT;

SELECT @cat AS category_id, @proc AS process_id,
       (SELECT COUNT(*) FROM dbo.process_form_field WHERE id_process_category = @proc) AS field_count,
       (SELECT COUNT(*) FROM dbo.task_process_category WHERE id_process_category = @proc) AS task_count,
       (SELECT COUNT(*) FROM dbo.user_task_request_general ut JOIN dbo.task_process_category t ON t.id = ut.id_task WHERE t.id_process_category = @proc) AS assignment_count;
