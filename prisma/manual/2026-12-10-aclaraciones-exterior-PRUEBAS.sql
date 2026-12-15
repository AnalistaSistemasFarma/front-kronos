-- Flujo «Aclaración de la orden de compra - Exportaciones» (GCV-04-FR-015) de Farmalógica (id_company 1) en KRONOSDB_PRUEBAS. 2026-12-10.
-- Proyecto 63 PROCESO ACLARACIONES EXTERIOR. Pedido de Nicolás Rivera (Compras: Diana Beltrán y Alberto Serrano).
-- Solo AGREGA filas (idempotente: si el proceso ya existe, no hace nada). Reversa: 2026-12-10-aclaraciones-exterior-reversa.sql
-- Solicitud inicial (lo amarillo de la plantilla): encabezado de la OC + cuadro de productos + adjunto de la OC.
-- Tareas (secuenciales):
--   0 Planeación · Revisar inventario de materiales            (Álvaro Chaparro)
--   1 Artes · Autorizar agotamiento o versión de material      (autorización · Wendy López)
--   2 Compras · Solicitud de compra de material                 (solo si «¿Requiere compra de material?» = Sí · Diana Beltrán y Alberto Serrano)
--   3 Dirección Técnica · Condiciones del producto              (autorización · Sonia Cristancho)
--   4 Planta · Acondicionamiento                                (autorización · Amanda Casiano)
--   5 Garantía de Calidad · Certificados                        (autorización · Adriana Cárdenas)
--   6 Comercial exterior · Cierre de la aclaración              (Carol Montoya; cierra la solicitud)
-- PRUEBAS: Carol Montoya, Alberto Serrano y Sonia Cristancho no existen en esta base; Carol y Sonia se reemplazan por el usuario QA y Compras queda solo con Diana Beltrán.
SET XACT_ABORT ON; SET NOCOUNT ON;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 50101, N'ABORTO: la base no es KRONOSDB_PRUEBAS', 1;
DECLARE @company INT = 1;
DECLARE @fallback BIT = 1;
DECLARE @nico NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'nicolas.rivera@gsslatam.com');
DECLARE @juan NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'juan.fonseca@gsslatam.com');
DECLARE @qa   NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'qa.sgc@gsslatam.com');
IF @nico IS NULL THROW 50102, N'ABORTO: no existe el usuario de Nicolás', 1;
IF @fallback = 1 AND @qa IS NULL THROW 50103, N'ABORTO: no existe el usuario QA', 1;

DECLARE @carol   NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'carol.montoya@farmalogica.com');
DECLARE @alvaro  NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'alvaro.chaparro@farmalogica.com');
DECLARE @wendy   NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'wendy.lopez@gsslatam.com');
DECLARE @diana   NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'diana.beltran@gsslatam.com');
DECLARE @alberto NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'alberto.serrano@farmalogica.com');
DECLARE @sonia   NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'sonia.cristancho@gsslatam.com');
DECLARE @amanda  NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'amanda.casiano@farmalogica.com');
DECLARE @adriana NVARCHAR(255) = (SELECT id FROM dbo.[user] WHERE email = N'adriana.cardenas@farmalogica.com');
IF @fallback = 0 AND (@carol IS NULL OR @alvaro IS NULL OR @wendy IS NULL OR @diana IS NULL OR @alberto IS NULL OR @sonia IS NULL OR @amanda IS NULL OR @adriana IS NULL)
  THROW 50104, N'ABORTO: falta algún responsable en la base', 1;
-- En PRUEBAS, quien no exista se reemplaza por el usuario QA (para poder probar el flujo).
IF @fallback = 1
BEGIN
  SET @carol = ISNULL(@carol, @qa); SET @alvaro = ISNULL(@alvaro, @qa); SET @wendy = ISNULL(@wendy, @qa);
  SET @sonia = ISNULL(@sonia, @qa); SET @amanda = ISNULL(@amanda, @qa); SET @adriana = ISNULL(@adriana, @qa);
  SET @diana = ISNULL(@diana, @qa);
END

IF EXISTS (SELECT 1 FROM dbo.process_category WHERE process = 'Aclaración de la orden de compra - Exportaciones')
BEGIN
  PRINT N'El proceso ya existe: no se hace nada.';
  SELECT id AS id_proceso FROM dbo.process_category WHERE process = 'Aclaración de la orden de compra - Exportaciones';
  RETURN;
END

BEGIN TRAN;
-- Responsables con acceso a Farmalógica (solo si les falta).
INSERT INTO dbo.company_user (id_company, id_user)
SELECT @company, x.id FROM (VALUES (@carol), (@alvaro), (@wendy), (@diana), (@alberto), (@sonia), (@amanda), (@adriana)) x(id)
WHERE x.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.company_user cu WHERE cu.id_user = x.id AND cu.id_company = @company)
GROUP BY x.id;

-- Categoría «Comercial exterior» en Farmalógica.
DECLARE @cat INT;
INSERT INTO dbo.category_request (category, active) VALUES (N'Comercial exterior', 1);
SET @cat = SCOPE_IDENTITY();
INSERT INTO dbo.company_category_request (id_category_request, id_company) VALUES (@cat, @company);
INSERT INTO dbo.user_category_request_general (id_category, id_user) VALUES (@cat, @nico);

-- Proceso.
DECLARE @proc INT;
INSERT INTO dbo.process_category (process, id_category_request, assigned, description, active, id_status, cost_center, is_external, consecutive_prefix)
VALUES ('Aclaración de la orden de compra - Exportaciones', @cat, @carol,
        N'Una solicitud por cada orden de compra del cliente del exterior (formato GCV-04-FR-015). Comercial exterior crea la solicitud con la OC y los productos; Planeación, Artes, Compras, Dirección Técnica, Planta y Garantía de Calidad diligencian su parte y autorizan.',
        1, 6, NULL, 0, N'ACL');
SET @proc = SCOPE_IDENTITY();
INSERT INTO dbo.user_process_category_request_general (id_process_category, id_user)
SELECT @proc, x.id FROM (VALUES (@nico), (@juan)) x(id) WHERE x.id IS NOT NULL;

-- Campos. Columnas de tabla: {"columns":[{key,label,type,required,options?}]}.
DECLARE @mk NVARCHAR(MAX) = N'["Numérico (MM/AAAA)","Alfanumérico (MMM/AAAA)","Especial (ver observaciones)"]';
DECLARE @mat NVARCHAR(MAX) = N'["Etiqueta","Inserto","Plegadiza"]';
DECLARE @fPais INT, @fIncoterm INT, @fCompra INT, @fAcepta INT;
INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, editable, active, display_order, config_json) VALUES
 (@proc, N'No. orden de compra del cliente', N'text', 1, 0, 1, 0, NULL),
 (@proc, N'Cliente', N'sap_business_partners', 1, 0, 1, 1, NULL),
 (@proc, N'Fecha de la orden de compra', N'date', 1, 0, 1, 2, NULL),
 (@proc, N'Fecha requerida para despacho (vacía = inmediato)', N'date', 0, 1, 1, 3, NULL),
 (@proc, N'Lugar de entrega (puerto o aeropuerto)', N'text', 1, 1, 1, 4, NULL);
INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, editable, active, display_order, config_json)
 VALUES (@proc, N'Incoterm', N'select', 1, 1, 1, 5, NULL); SET @fIncoterm = SCOPE_IDENTITY();
INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, editable, active, display_order, config_json)
 VALUES (@proc, N'País', N'select', 1, 1, 1, 6, NULL); SET @fPais = SCOPE_IDENTITY();
INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, editable, active, display_order, config_json) VALUES
 (@proc, N'Productos de la orden de compra', N'table', 1, 1, 1, 7,
  N'{"columns":[{"key":"articulo","label":"Artículo (SAP)","type":"sap_items","required":true},{"key":"cantidad","label":"Cantidad (unidades primarias)","type":"number","required":true},{"key":"presentacion","label":"Presentación","type":"text","required":true},{"key":"marcacion_etiqueta","label":"Marcación especial etiqueta","type":"select","required":true,"options":' + @mk + N'},{"key":"marcacion_plegadiza","label":"Marcación especial plegadiza","type":"select","required":true,"options":' + @mk + N'},{"key":"tipo_venta","label":"Tipo de venta","type":"select","required":true,"options":["Presupuesto","Licitación","Oportunidad","Privado","Reposición por daño logístico","Reposición de material"]},{"key":"licitacion","label":"No. de licitación (si aplica)","type":"text","required":false},{"key":"titular","label":"Titular del registro sanitario","type":"text","required":true},{"key":"requisitos","label":"Requisitos adicionales","type":"select","required":true,"options":["N.A","Sello de seguridad","Data Matrix + sello de seguridad"]},{"key":"muestras","label":"Muestras adicionales","type":"text","required":false}]}'),
 (@proc, N'Observaciones de Comercial exterior', N'text', 0, 1, 1, 8, NULL),
 (@proc, N'[Planeación] Inventario de materiales', N'table', 0, 1, 1, 9,
  N'{"columns":[{"key":"articulo","label":"Artículo (SAP)","type":"sap_items","required":true},{"key":"material","label":"Material","type":"select","required":true,"options":' + @mat + N'},{"key":"inv1_cantidad","label":"Inventario disponible 1: cantidad","type":"number","required":false},{"key":"inv1_version","label":"Inventario disponible 1: versión","type":"text","required":false},{"key":"inv2_cantidad","label":"Inventario disponible 2: cantidad","type":"number","required":false},{"key":"inv2_version","label":"Inventario disponible 2: versión","type":"text","required":false}]}');
INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, editable, active, display_order, config_json)
 VALUES (@proc, N'[Planeación] ¿Requiere compra de material?', N'select', 0, 1, 1, 10, NULL); SET @fCompra = SCOPE_IDENTITY();
INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, editable, active, display_order, config_json) VALUES
 (@proc, N'[Artes] Autorización de agotamiento o versión', N'table', 0, 1, 1, 11,
  N'{"columns":[{"key":"articulo","label":"Artículo (SAP)","type":"sap_items","required":true},{"key":"material","label":"Material","type":"select","required":true,"options":' + @mat + N'},{"key":"version_aprobada","label":"Versión aprobada para agotamiento","type":"text","required":false},{"key":"fecha_limite","label":"Fecha límite de agotamiento","type":"date","required":false},{"key":"version_nueva","label":"Versión nueva (si no se autoriza)","type":"text","required":false}]}'),
 (@proc, N'[Compras] Compra de material', N'table', 0, 1, 1, 12,
  N'{"columns":[{"key":"articulo","label":"Artículo (SAP)","type":"sap_items","required":true},{"key":"material","label":"Material","type":"select","required":true,"options":' + @mat + N'},{"key":"solicitud_compra","label":"No. solicitud de compra","type":"text","required":true},{"key":"fecha_entrega","label":"Fecha estimada de entrega del material","type":"date","required":true}]}'),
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
 VALUES (@proc, N'[Comercial exterior] ¿Acepta la propuesta de marcación de Planta?', N'select', 0, 1, 1, 20, NULL); SET @fAcepta = SCOPE_IDENTITY();

INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES
 (@fIncoterm, N'CIP', 1, 1), (@fIncoterm, N'CIF', 1, 2), (@fIncoterm, N'FCA', 1, 3), (@fIncoterm, N'EXW', 1, 4), (@fIncoterm, N'FOB', 1, 5), (@fIncoterm, N'DAP', 1, 6),
 (@fPais, N'Bolivia', 1, 1), (@fPais, N'Chile', 1, 2), (@fPais, N'Ecuador', 1, 3), (@fPais, N'El Salvador', 1, 4), (@fPais, N'Estados Unidos', 1, 5),
 (@fPais, N'Guatemala', 1, 6), (@fPais, N'Honduras', 1, 7), (@fPais, N'México', 1, 8), (@fPais, N'Nicaragua', 1, 9), (@fPais, N'Panamá', 1, 10),
 (@fPais, N'Perú', 1, 11), (@fPais, N'Venezuela', 1, 12), (@fPais, N'Otro', 1, 13),
 (@fAcepta, N'Sí', 1, 1), (@fAcepta, N'No', 1, 2), (@fAcepta, N'No aplica', 1, 3);
DECLARE @optCompraSi INT;
INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@fCompra, N'Sí', 1, 1); SET @optCompraSi = SCOPE_IDENTITY();
INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order) VALUES (@fCompra, N'No', 1, 2);

-- Adjunto obligatorio.
INSERT INTO dbo.file_process_category (id_process_category, file_label, required, active, display_order)
VALUES (@proc, N'Orden de compra del cliente', 1, 1, 0);

-- Tipos de autorización y sus autorizadores.
DECLARE @taArtes INT, @taDT INT, @taPlanta INT, @taCal INT;
INSERT INTO dbo.types_authorization (type_authorization) VALUES (N'Aclaraciones exterior · Artes'); SET @taArtes = SCOPE_IDENTITY();
INSERT INTO dbo.types_authorization (type_authorization) VALUES (N'Aclaraciones exterior · Dirección Técnica'); SET @taDT = SCOPE_IDENTITY();
INSERT INTO dbo.types_authorization (type_authorization) VALUES (N'Aclaraciones exterior · Planta'); SET @taPlanta = SCOPE_IDENTITY();
INSERT INTO dbo.types_authorization (type_authorization) VALUES (N'Aclaraciones exterior · Garantía de Calidad'); SET @taCal = SCOPE_IDENTITY();
INSERT INTO dbo.user_types_authorization (type_authorization, id_user) VALUES (@taArtes, @wendy), (@taDT, @sonia), (@taPlanta, @amanda), (@taCal, @adriana);

-- Tareas.
DECLARE @t0 INT, @t1 INT, @t2 INT, @t3 INT, @t4 INT, @t5 INT, @t6 INT;
INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
VALUES (N'Planeación · Revisar inventario de materiales', @proc, 1, 0, NULL, 1, 0, 0, NULL, NULL, N'normal', 0); SET @t0 = SCOPE_IDENTITY();
INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
VALUES (N'Artes · Autorizar agotamiento o versión de material', @proc, 1, 0, NULL, 1, 1, 1, @taArtes, NULL, N'authorization', 0); SET @t1 = SCOPE_IDENTITY();
INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
VALUES (N'Compras · Solicitud de compra de material', @proc, 1, 0, NULL, 1, 2, 0, NULL, NULL, N'normal', 0); SET @t2 = SCOPE_IDENTITY();
INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
VALUES (N'Dirección Técnica · Condiciones del producto', @proc, 1, 0, NULL, 1, 3, 1, @taDT, NULL, N'authorization', 0); SET @t3 = SCOPE_IDENTITY();
INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
VALUES (N'Planta · Acondicionamiento (marcación, lote y vencimiento)', @proc, 1, 0, NULL, 1, 4, 1, @taPlanta, NULL, N'authorization', 0); SET @t4 = SCOPE_IDENTITY();
INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
VALUES (N'Garantía de Calidad · Certificados', @proc, 1, 0, NULL, 1, 5, 1, @taCal, NULL, N'authorization', 0); SET @t5 = SCOPE_IDENTITY();
INSERT INTO dbo.task_process_category (task, id_process_category, active, cost, cost_center, is_sequential, display_order, is_authorization, type_authorization, id_linked_process, task_kind, closes_request)
VALUES (N'Comercial exterior · Cierre de la aclaración', @proc, 1, 0, NULL, 1, 6, 0, NULL, NULL, N'normal', 1); SET @t6 = SCOPE_IDENTITY();

INSERT INTO dbo.task_condition_option (id_task, id_option) VALUES (@t2, @optCompraSi);

INSERT INTO dbo.user_task_request_general (id_task, id_user)
SELECT t.id_task, t.id_user FROM (VALUES
  (@t0, @alvaro), (@t1, @wendy), (@t2, @diana), (@t2, @alberto), (@t3, @sonia), (@t4, @amanda), (@t5, @adriana), (@t6, @carol)
) t(id_task, id_user)
WHERE t.id_user IS NOT NULL
GROUP BY t.id_task, t.id_user;
COMMIT;

SELECT @cat AS id_categoria, @proc AS id_proceso,
       (SELECT COUNT(*) FROM dbo.process_form_field WHERE id_process_category = @proc) AS campos,
       (SELECT COUNT(*) FROM dbo.task_process_category WHERE id_process_category = @proc) AS tareas,
       (SELECT COUNT(*) FROM dbo.user_task_request_general ut JOIN dbo.task_process_category t ON t.id = ut.id_task WHERE t.id_process_category = @proc) AS asignaciones;
