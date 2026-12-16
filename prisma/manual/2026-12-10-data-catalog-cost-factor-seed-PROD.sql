/*
  PROD copy (2026-12-11) of the PRUEBAS script C12-cost-factor-seed-TEST.sql (traspasos/mis-tableros-piloto-20261210/sql),
  for the general release approved by Nicolás Rivera ("De una todos", SynerLink prod conv 1, msg 51042).
  Changes: the database check (KRONOSDB) and a guard that the company ids 1, 2, 3 and 6 are the same companies as in
  PRUEBAS (FARMALOGICA, RYAN, ONELATAMPHARMA, MEDITRACK). Run AFTER 2026-12-10-data-catalog-value-map-PROD.sql.
  Nicolas Rivera corrects the map in the data catalog admin screen (cost factor tab).
*/
/*
  PRUEBAS: default cost factor map (value map cost_factor), seeded from the REAL item groups and GL accounts
  of purchase order lines since 2025-01-01 in the 7 PRUEBAS companies (registros/po-probe-143728.log,
  registros/account-probe-*.log). Nicolas Rivera corrects it in the data catalog admin screen (cost factor tab).
  Rule: the longest GL account prefix of the line wins (company rule before "all"), then the item group.
  74 rows. Only inserts missing rows (idempotent).
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK+THROW.
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB' THROW 53321, N'KRONOSDB (production) only.', 1;
IF OBJECT_ID(N'dbo.data_catalog_value_map', N'U') IS NULL THROW 53324, N'Run 2026-12-10-data-catalog-value-map-PROD.sql first.', 1;
IF (SELECT COUNT(*) FROM dbo.company WHERE (id_company = 1 AND company LIKE N'FARMALOGICA%') OR (id_company = 2 AND company LIKE N'LABORATORIOS RYAN%')
      OR (id_company = 3 AND LTRIM(RTRIM(company)) = N'ONELATAMPHARMA') OR (id_company = 6 AND LTRIM(RTRIM(company)) = N'MEDITRACK')) <> 4
  THROW 53325, N'Company ids differ from PRUEBAS: nothing was changed.', 1;
DECLARE @nico NVARCHAR(255) = (SELECT TOP 1 id FROM dbo.[user] WHERE LOWER(email) = N'nicolas.rivera@gsslatam.com');
IF @nico IS NULL THROW 53322, N'Missing Nicolás.', 1;
DECLARE @rows TABLE (id_company INT NULL, source_kind NVARCHAR(20), source_value NVARCHAR(200), target_value NVARCHAR(100));
INSERT INTO @rows VALUES
  (NULL, N'account_prefix', N'1405', N'Materia prima'),
  (NULL, N'account_prefix', N'1465', N'Materia prima'),
  (NULL, N'account_prefix', N'1460', N'Material de empaque'),
  (NULL, N'account_prefix', N'1430', N'Mercancía para la venta'),
  (NULL, N'account_prefix', N'1435', N'Mercancía para la venta'),
  (NULL, N'account_prefix', N'1490', N'Mercancía para la venta'),
  (NULL, N'account_prefix', N'7345', N'Mantenimiento'),
  (NULL, N'account_prefix', N'5145', N'Mantenimiento'),
  (NULL, N'account_prefix', N'5245', N'Mantenimiento'),
  (NULL, N'account_prefix', N'7360', N'Mantenimiento'),
  (NULL, N'account_prefix', N'739580', N'Mantenimiento'),
  (NULL, N'account_prefix', N'739585', N'Servicios'),
  (NULL, N'account_prefix', N'739592', N'Materia prima'),
  (NULL, N'account_prefix', N'7335', N'Servicios'),
  (NULL, N'account_prefix', N'7320', N'Servicios'),
  (NULL, N'account_prefix', N'5135', N'Servicios'),
  (NULL, N'account_prefix', N'5235', N'Servicios'),
  (NULL, N'account_prefix', N'5210', N'Servicios'),
  (NULL, N'account_prefix', N'5110', N'Servicios'),
  (NULL, N'account_prefix', N'4165', N'Servicios'),
  (NULL, N'account_prefix', N'739525', N'Administrativo'),
  (NULL, N'account_prefix', N'739530', N'Administrativo'),
  (NULL, N'account_prefix', N'739545', N'Administrativo'),
  (NULL, N'account_prefix', N'739560', N'Administrativo'),
  (NULL, N'account_prefix', N'739595', N'Administrativo'),
  (NULL, N'account_prefix', N'5105', N'Administrativo'),
  (NULL, N'account_prefix', N'5195', N'Administrativo'),
  (NULL, N'account_prefix', N'5205', N'Administrativo'),
  (NULL, N'account_prefix', N'5295', N'Administrativo'),
  (NULL, N'account_prefix', N'7205', N'Administrativo'),
  (NULL, N'account_prefix', N'5155', N'Administrativo'),
  (NULL, N'account_prefix', N'15', N'Administrativo'),
  (NULL, N'account_prefix', N'16', N'Administrativo'),
  (NULL, N'account_prefix', N'17', N'Administrativo'),
  (NULL, N'item_group', N'SERVICIOS', N'Servicios'),
  (1, N'item_group', N'CAJA PLEGADIZAS', N'Material de empaque'),
  (1, N'item_group', N'Cajas plegadizas', N'Material de empaque'),
  (1, N'item_group', N'Cajas corrugadas', N'Material de empaque'),
  (1, N'item_group', N'ETIQUETAS', N'Material de empaque'),
  (1, N'item_group', N'FRASCOS', N'Material de empaque'),
  (1, N'item_group', N'Tapón', N'Material de empaque'),
  (1, N'item_group', N'AGRAFES', N'Material de empaque'),
  (1, N'item_group', N'MP Penicilinas', N'Materia prima'),
  (1, N'item_group', N'MP Cefalosporinas', N'Materia prima'),
  (1, N'item_group', N'MP Carbapenem', N'Materia prima'),
  (1, N'item_group', N'MP Monobactamicos', N'Materia prima'),
  (1, N'item_group', N'VITAMINA', N'Materia prima'),
  (1, N'item_group', N'ANALGESICO', N'Materia prima'),
  (2, N'item_group', N'MATERIAL DE ENVASE Y EMPAQUE RYAN', N'Material de empaque'),
  (2, N'item_group', N'MATERIAL DE ENVASE Y EMPAQUE TERCEROS', N'Material de empaque'),
  (2, N'item_group', N'MATERIA PRIMA NACIONAL', N'Materia prima'),
  (2, N'item_group', N'MATERIA PRIMA IMPORTADA', N'Materia prima'),
  (2, N'item_group', N'MATERIA PRIMA TERCEROS', N'Materia prima'),
  (2, N'item_group', N'IMPLEMENTOS LABORATORIOS', N'Materia prima'),
  (2, N'item_group', N'OTROS INSUMOS', N'Materia prima'),
  (2, N'item_group', N'SERVICIOS DE MANTENIMIENTO', N'Mantenimiento'),
  (2, N'item_group', N'REPUESTOS E IMPLEMENTOS MATENIMIENTO', N'Mantenimiento'),
  (2, N'item_group', N'SERVICIO CALIBRACIÓN Y CALIFICACIÓN EQUIPOS', N'Mantenimiento'),
  (2, N'item_group', N'IMPLEMENTOS PRODUCCIÓN', N'Mantenimiento'),
  (2, N'item_group', N'FILTROS Y MEMBRANAS', N'Mantenimiento'),
  (2, N'item_group', N'OTROS SERVICIOS', N'Servicios'),
  (2, N'item_group', N'ANALISIS DE TERCEROS DE MP-MEE-PT', N'Servicios'),
  (2, N'item_group', N'INSUMOS ASEO', N'Administrativo'),
  (2, N'item_group', N'INSUMOS OFICINA Y PAPELERÍA', N'Administrativo'),
  (2, N'item_group', N'INSUMOS CAFETERÍA', N'Administrativo'),
  (3, N'item_group', N'MEDICAMENTO', N'Mercancía para la venta'),
  (3, N'item_group', N'MEDICO QUIRURGICO', N'Mercancía para la venta'),
  (3, N'item_group', N'VITAL NO DISPONIBLE', N'Mercancía para la venta'),
  (3, N'item_group', N'VACUNAS', N'Mercancía para la venta'),
  (3, N'item_group', N'HEMODERIVADO', N'Mercancía para la venta'),
  (3, N'item_group', N'NUTRICION', N'Mercancía para la venta'),
  (3, N'item_group', N'COSMETICO', N'Mercancía para la venta'),
  (3, N'item_group', N'ASEO Y LIMPIEZA', N'Administrativo'),
  (6, N'item_group', N'SERVICIOS DE CALIFICACION', N'Mantenimiento');
BEGIN TRANSACTION;
INSERT INTO dbo.data_catalog_value_map (map_key, id_company, source_kind, source_value, target_value, updated_by)
SELECT N'cost_factor', r.id_company, r.source_kind, r.source_value, r.target_value, @nico
  FROM @rows r
 WHERE NOT EXISTS (SELECT 1 FROM dbo.data_catalog_value_map m WHERE m.map_key = N'cost_factor' AND m.source_kind = r.source_kind
                     AND m.source_value = r.source_value AND ISNULL(m.id_company, -1) = ISNULL(r.id_company, -1));
DECLARE @n INT = @@ROWCOUNT;
INSERT INTO dbo.data_catalog_change_log (id_data_source, source_key, entity, action, changed_by, detail)
VALUES (NULL, N'cost_factor', N'value_map', N'create', @nico, CONCAT(N'{"script":"C12 default cost factor map","rows":', @n, N'}'));
IF (SELECT COUNT(*) FROM dbo.data_catalog_value_map WHERE map_key = N'cost_factor') < 74
BEGIN ROLLBACK TRANSACTION; THROW 53323, N'Validation failed: fewer rows than expected.', 1; END;
COMMIT TRANSACTION;
SELECT @n AS inserted, (SELECT COUNT(*) FROM dbo.data_catalog_value_map WHERE map_key = N'cost_factor') AS total;
