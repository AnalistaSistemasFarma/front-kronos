/*
  MANUAL STEP (PROD) — Virtual warehouses: subprocess, access and the Tocancipá seed. 2026-12-11.
  DATABASE: KRONOSDB (production). NOT EXECUTED: run with the prod package, outside 7:00-19:00. Run AFTER 2026-12-11-virtual-warehouses-PROD.sql.
  Requested by Nicolás Rivera, SynerLink prod conversation 1, message 51903 (plans sent by Juan Mora).

  WHAT IT DOES (idempotent; it only inserts what is missing):
    1. Subprocess «Bodegas virtuales» (/process/virtual-warehouses) under the process «Asuntos regulatorios».
    2. Grants it ONLY to Nicolás Rivera in UNIDOSSIS (other people: Administración -> Usuarios, after his OK).
    3. Warehouse TOC-43A «Bodega Blitz Tocancipá» of UNIDOSSIS: 4 plans, 17 zones, 9 racks, 10 routes.
       Geometry generated from the vector PDFs (generator in the hand-off folder bodega-virtual-tocancipa-20261211).
  Companies, process and user are resolved by NAME (ids differ between KRONOSDB and KRONOSDB_PRUEBAS).

  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK + THROW.
  ROLLBACK: 2026-12-11-virtual-warehouses-seed-rollback.sql (data and subprocess) or the full schema rollback.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB')
  THROW 53321, N'Unexpected database for this seed script.', 1;
IF OBJECT_ID(N'dbo.warehouse_route', N'U') IS NULL
  THROW 53322, N'Run 2026-12-11-virtual-warehouses-PROD.sql first.', 1;

DECLARE @company INT = (SELECT TOP 1 id_company FROM dbo.company WHERE LTRIM(RTRIM(company)) = N'UNIDOSSIS' ORDER BY id_company);
DECLARE @process INT = (SELECT TOP 1 id_process FROM dbo.process WHERE process = N'Asuntos regulatorios' ORDER BY id_process);
DECLARE @nico NVARCHAR(255) = (SELECT TOP 1 id FROM dbo.[user] WHERE LOWER(email) = N'nicolas.rivera@gsslatam.com');
DECLARE @nicoCompanyUser INT = (SELECT TOP 1 id_company_user FROM dbo.company_user WHERE id_user = @nico AND id_company = @company);
IF @company IS NULL OR @process IS NULL OR @nico IS NULL OR @nicoCompanyUser IS NULL
  THROW 53323, N'Missing prerequisite (company UNIDOSSIS, process Asuntos regulatorios, or Nicolás Rivera in UNIDOSSIS).', 1;

BEGIN TRANSACTION;

-- 1-2. Subprocess and the only grant ----------------------------------------------------------------
DECLARE @url NVARCHAR(200) = N'/process/virtual-warehouses';
DECLARE @sub INT = (SELECT TOP 1 id_subprocess FROM dbo.subprocess WHERE subprocess_url = @url ORDER BY id_subprocess);
IF @sub IS NULL
BEGIN
  INSERT INTO dbo.subprocess (subprocess, id_process, subprocess_url) VALUES (N'Bodegas virtuales', @process, @url);
  SET @sub = SCOPE_IDENTITY();
END;
IF NOT EXISTS (SELECT 1 FROM dbo.subprocess_user_company WHERE id_subprocess = @sub AND id_company_user = @nicoCompanyUser)
  INSERT INTO dbo.subprocess_user_company (id_subprocess, id_company_user) VALUES (@sub, @nicoCompanyUser);

-- 3. Warehouse ----------------------------------------------------------------------------------------
DECLARE @wh INT = (SELECT id_warehouse FROM dbo.warehouse WHERE id_company = @company AND code = N'TOC-43A');
IF @wh IS NULL
BEGIN
  INSERT INTO dbo.warehouse (id_company, code, name, address, city, plan_scale, outline, wall_height_m, notes, created_by)
  VALUES (@company, N'TOC-43A', N'Bodega Blitz Tocancipá', N'Parque Industrial Gran Sabana, bodega 43A', N'Tocancipá', N'1:90',
          N'[[3.86,0.0],[87.2,0.0],[87.2,4.18],[84.08,4.18],[84.08,50.07],[86.8,50.07],[86.8,62.27],[0.0,62.27],[0.0,46.16],[3.86,46.16]]', 8, N'Geometría extraída de los planos vectoriales PN-067-1, PN-067 y PN-067-3 (2026-10-13). La escala nominal de los planos es 1:90; en el PDF A3 recibido 1 punto = 0.16272 m, calibrado con 17 cotas del plano (error máximo 0.004 m). Alturas aproximadas: el plano es 2D. Segundo nivel (vestieres y cafetería) no modelado.', @nico);
  SET @wh = SCOPE_IDENTITY();
END;

-- Plans
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_plan WHERE id_warehouse = @wh AND code = N'PN-067-1')
  INSERT INTO dbo.warehouse_plan (id_warehouse, code, title, kind, plan_scale, plan_date, file_name, sort_order) VALUES (@wh, N'PN-067-1', N'Arquitectónico primer nivel', N'architectural', N'1:90', N'2026-10-13', N'Sheet-ARQUITECT_NICO PRIMER NIVEL.pdf', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_plan WHERE id_warehouse = @wh AND code = N'PN-067')
  INSERT INTO dbo.warehouse_plan (id_warehouse, code, title, kind, plan_scale, plan_date, file_name, sort_order) VALUES (@wh, N'PN-067', N'Ruta de personal', N'route', N'1:90', N'2026-10-13', N'Sheet-RUTA PERSONAL.pdf', 2);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_plan WHERE id_warehouse = @wh AND code = N'PN-067-3')
  INSERT INTO dbo.warehouse_plan (id_warehouse, code, title, kind, plan_scale, plan_date, file_name, sort_order) VALUES (@wh, N'PN-067-3', N'Ruta de materiales, equipos y dispositivos médicos', N'route', N'1:90', N'2026-10-13', N'Sheet-RUTA MATERIALES EQUIPOS Y DISPOSITIVOS MEDICOS.pdf', 3);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_plan WHERE id_warehouse = @wh AND code = N'VISTA-3D')
  INSERT INTO dbo.warehouse_plan (id_warehouse, code, title, kind, plan_scale, plan_date, file_name, sort_order) VALUES (@wh, N'VISTA-3D', N'Vista 3D isométrica esquemática (no a escala)', N'sketch_3d', NULL, N'2026-12-11', N'OLP_VISTAS_3D_PLANOS_UNIDOSSIS_2026-12-11.pdf', 4);

-- Zones (numbers and names from the legend of the 3D sketch; polygons in meters)
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 1)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 1, N'Recepción, devoluciones y retirados del mercado DM + despachos DM', N'medical_devices', N'#8E5BC8', N'[[5.44,0.11],[12.59,0.11],[12.59,4.83],[5.44,4.83]]', 0.1, N'Geometría aproximada: límites leídos de rótulos o líneas punteadas del plano PN-067-1 y del boceto 3D. Zona demarcada en el piso.', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 2)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 2, N'Recepción y despachos de medicamentos y alimentos', N'medicines', N'#1F6FB5', N'[[5.44,5.0],[11.46,5.0],[11.46,46.16],[5.44,46.16]]', 0.1, N'Geometría extraída del plano vectorial PN-067-1 (escala calibrada con las cotas, ±0,3 m). Zona demarcada en el piso.', 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 3)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 3, N'Rechazo y devoluciones de equipos y DM', N'returns_rejections', N'#C9504B', N'[[22.03,2.88],[32.61,2.88],[32.61,4.83],[22.03,4.83]]', 0.1, N'Geometría aproximada: límites leídos de rótulos o líneas punteadas del plano PN-067-1 y del boceto 3D. Zona demarcada en el piso.', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 4)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 4, N'Oficina ingeniero biomédico', N'offices_services', N'#A3A3A3', N'[[84.08,0.0],[87.2,0.0],[87.2,4.18],[84.08,4.18]]', 3.0, N'Geometría extraída del plano vectorial PN-067-1 (escala calibrada con las cotas, ±0,3 m). Altura aproximada: el plano es 2D.', 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 5)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 5, N'Oficinas (sala de juntas, dirección de operaciones, islas de trabajo)', N'offices_services', N'#A3A3A3', N'[[0.0,46.16],[23.66,46.16],[23.66,53.65],[0.0,53.65]]', 3.0, N'Geometría aproximada: límites leídos de rótulos o líneas punteadas del plano PN-067-1 y del boceto 3D. Altura aproximada: el plano es 2D.', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 6)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 6, N'Cafetería, mantenimiento, vestieres e insumos', N'offices_services', N'#A3A3A3', N'[[0.0,53.65],[23.66,53.65],[23.66,62.27],[0.0,62.27]]', 3.0, N'Geometría aproximada: límites leídos de rótulos o líneas punteadas del plano PN-067-1 y del boceto 3D. Altura aproximada: el plano es 2D.', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 7)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 7, N'Devoluciones, rechazo y retirados del mercado (medicamentos y alimentos)', N'returns_rejections', N'#C9504B', N'[[23.66,53.98],[33.99,53.98],[33.99,62.27],[23.66,62.27]]', 3.0, N'Geometría extraída del plano vectorial PN-067-1 (escala calibrada con las cotas, ±0,3 m). Altura aproximada: el plano es 2D.', 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 8)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 8, N'Inspección de calidad', N'quality_inspection', N'#5BAA6E', N'[[34.07,54.46],[44.98,54.46],[44.98,61.62],[34.07,61.62]]', 0.1, N'Geometría extraída del plano vectorial PN-067-1 (escala calibrada con las cotas, ±0,3 m). Zona demarcada en el piso.', 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 9)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 9, N'Medicamentos controlados y de alto costo', N'controlled_high_cost', N'#2F4A8A', N'[[44.98,54.14],[53.28,54.14],[53.28,61.62],[44.98,61.62]]', 3.0, N'Geometría extraída del plano vectorial PN-067-1 (escala calibrada con las cotas, ±0,3 m). Altura aproximada: el plano es 2D.', 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 10)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 10, N'Cargadores, transformadores y control eléctrico', N'offices_services', N'#A3A3A3', N'[[53.93,53.32],[63.36,53.32],[63.36,62.27],[53.93,62.27]]', 3.0, N'Geometría extraída del plano vectorial PN-067-1 (escala calibrada con las cotas, ±0,3 m). Altura aproximada: el plano es 2D.', 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 11)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 11, N'Alistamiento de pedidos del cuarto frío', N'cold_chain', N'#7FC4E0', N'[[63.36,53.32],[68.9,53.32],[68.9,62.27],[63.36,62.27]]', 3.0, N'Geometría extraída del plano vectorial PN-067-1 (escala calibrada con las cotas, ±0,3 m). Altura aproximada: el plano es 2D.', 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 12)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 12, N'Cuarto frío', N'cold_chain', N'#7FC4E0', N'[[68.9,53.32],[73.86,53.32],[73.86,62.27],[68.9,62.27]]', 3.5, N'Geometría extraída del plano vectorial PN-067-1 (escala calibrada con las cotas, ±0,3 m). Altura aproximada: el plano es 2D.', 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 13)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 13, N'Ingreso y salida de acondicionamiento', N'conditioning', N'#E5A33B', N'[[73.94,35.75],[83.54,35.75],[83.54,38.68],[73.94,38.68]]', 0.1, N'Geometría aproximada: límites leídos de rótulos o líneas punteadas del plano PN-067-1 y del boceto 3D. Zona demarcada en el piso.', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 14)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 14, N'Acondicionamiento: marcación institucional, alimentos y DM', N'conditioning', N'#E5A33B', N'[[73.94,38.68],[83.54,38.68],[83.54,50.88],[73.94,50.88]]', 3.0, N'Geometría extraída del plano vectorial PN-067-1 (escala calibrada con las cotas, ±0,3 m). Altura aproximada: el plano es 2D.', 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 15)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 15, N'Vestier, lavado de manos y oficina de acondicionamiento', N'offices_services', N'#A3A3A3', N'[[73.86,50.88],[84.03,50.88],[84.03,57.07],[73.86,57.07]]', 3.0, N'Geometría aproximada: límites leídos de rótulos o líneas punteadas del plano PN-067-1 y del boceto 3D. Altura aproximada: el plano es 2D.', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 16)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 16, N'Escalera, ingreso y salida, planta de emergencia', N'offices_services', N'#A3A3A3', N'[[73.86,57.07],[84.03,57.07],[84.03,62.27],[73.86,62.27]]', 3.0, N'Geometría aproximada: límites leídos de rótulos o líneas punteadas del plano PN-067-1 y del boceto 3D. Altura aproximada: el plano es 2D.', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_zone WHERE id_warehouse = @wh AND zone_number = 17)
  INSERT INTO dbo.warehouse_zone (id_warehouse, zone_number, name, category, color, polygon, height_m, notes, is_approximate)
  VALUES (@wh, 17, N'Recepción de equipos y DM', N'medical_devices', N'#8E5BC8', N'[[84.08,50.07],[86.8,50.07],[86.8,62.27],[84.08,62.27]]', 0.1, N'Geometría aproximada: límites leídos de rótulos o líneas punteadas del plano PN-067-1 y del boceto 3D. Zona demarcada en el piso.', 1);

-- Racks (footprint from the plan; height and levels approximate)
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_rack WHERE id_warehouse = @wh AND code = N'R-DM')
  INSERT INTO dbo.warehouse_rack (id_warehouse, code, name, category, color, x_m, z_m, width_m, depth_m, height_m, levels, notes, is_approximate)
  VALUES (@wh, N'R-DM', N'Almacenamiento de dispositivos médicos', N'medical_devices', N'#8E5BC8', 22.08, 0.33, 23.19, 2.52, 6.0, 5, N'Huella extraída del plano PN-067-1; altura y niveles aproximados (boceto 3D).', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_rack WHERE id_warehouse = @wh AND code = N'R-EQ')
  INSERT INTO dbo.warehouse_rack (id_warehouse, code, name, category, color, x_m, z_m, width_m, depth_m, height_m, levels, notes, is_approximate)
  VALUES (@wh, N'R-EQ', N'Almacenamiento de equipos médicos', N'medical_devices', N'#8E5BC8', 47.86, 0.33, 30.87, 1.69, 6.0, 5, N'Huella extraída del plano PN-067-1; altura y niveles aproximados (boceto 3D).', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_rack WHERE id_warehouse = @wh AND code = N'R-E7')
  INSERT INTO dbo.warehouse_rack (id_warehouse, code, name, category, color, x_m, z_m, width_m, depth_m, height_m, levels, notes, is_approximate)
  VALUES (@wh, N'R-E7', N'Estante 7', N'general_storage', N'#4A78A6', 72.75, 19.84, 11.09, 3.84, 6.0, 5, N'Huella extraída del plano PN-067-1; altura y niveles aproximados (boceto 3D).', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_rack WHERE id_warehouse = @wh AND code = N'R-E5')
  INSERT INTO dbo.warehouse_rack (id_warehouse, code, name, category, color, x_m, z_m, width_m, depth_m, height_m, levels, notes, is_approximate)
  VALUES (@wh, N'R-E5', N'Estantes 5', N'general_storage', N'#4A78A6', 21.76, 27.63, 56.64, 3.82, 6.0, 5, N'Huella extraída del plano PN-067-1; altura y niveles aproximados (boceto 3D).', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_rack WHERE id_warehouse = @wh AND code = N'R-AL')
  INSERT INTO dbo.warehouse_rack (id_warehouse, code, name, category, color, x_m, z_m, width_m, depth_m, height_m, levels, notes, is_approximate)
  VALUES (@wh, N'R-AL', N'Zona de almacenamiento de alimentos', N'medicines', N'#1F6FB5', 21.76, 35.31, 46.42, 3.84, 6.0, 5, N'Huella extraída del plano PN-067-1; altura y niveles aproximados (boceto 3D).', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_rack WHERE id_warehouse = @wh AND code = N'R-E1')
  INSERT INTO dbo.warehouse_rack (id_warehouse, code, name, category, color, x_m, z_m, width_m, depth_m, height_m, levels, notes, is_approximate)
  VALUES (@wh, N'R-E1', N'Estantes 1', N'general_storage', N'#4A78A6', 23.66, 43.74, 44.65, 3.87, 6.0, 5, N'Huella extraída del plano PN-067-1; altura y niveles aproximados (boceto 3D).', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_rack WHERE id_warehouse = @wh AND code = N'R-Z7')
  INSERT INTO dbo.warehouse_rack (id_warehouse, code, name, category, color, x_m, z_m, width_m, depth_m, height_m, levels, notes, is_approximate)
  VALUES (@wh, N'R-Z7', N'Estantería del área de devoluciones (zona 7)', N'returns_rejections', N'#C9504B', 23.66, 60.31, 10.32, 1.87, 2.4, 3, N'Huella extraída del plano PN-067-1; altura y niveles aproximados (boceto 3D).', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_rack WHERE id_warehouse = @wh AND code = N'R-CF1')
  INSERT INTO dbo.warehouse_rack (id_warehouse, code, name, category, color, x_m, z_m, width_m, depth_m, height_m, levels, notes, is_approximate)
  VALUES (@wh, N'R-CF1', N'Estantería de alistamiento del cuarto frío', N'cold_chain', N'#7FC4E0', 64.1, 56.9, 0.97, 4.89, 2.2, 4, N'Huella extraída del plano PN-067-1; altura y niveles aproximados (boceto 3D).', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_rack WHERE id_warehouse = @wh AND code = N'R-CF2')
  INSERT INTO dbo.warehouse_rack (id_warehouse, code, name, category, color, x_m, z_m, width_m, depth_m, height_m, levels, notes, is_approximate)
  VALUES (@wh, N'R-CF2', N'Estantería del cuarto frío', N'cold_chain', N'#7FC4E0', 67.92, 56.9, 0.9, 4.89, 2.2, 4, N'Huella extraída del plano PN-067-1; altura y niveles aproximados (boceto 3D).', 1);

-- Routes (polylines traced on PN-067 and PN-067-3, in walking order)
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_route WHERE id_warehouse = @wh AND name = N'Devoluciones y producto retirado del mercado (equipos y DM)')
  INSERT INTO dbo.warehouse_route (id_warehouse, route_type, name, color, points, description, sort_order, is_approximate)
  VALUES (@wh, N'returns', N'Devoluciones y producto retirado del mercado (equipos y DM)', N'#00C040', N'[[8.71,2.52],[13.82,2.52],[13.82,7.83],[48.64,7.83],[48.64,3.66],[29.01,3.66],[29.01,2.46]]', N'Del muelle de dispositivos médicos (zona 1) al área de devoluciones (zona 3). Trazado extraído de las hojas de rutas (PN-067 y PN-067-3).', 1, 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_route WHERE id_warehouse = @wh AND name = N'Ingreso de equipos y DM para recepción')
  INSERT INTO dbo.warehouse_route (id_warehouse, route_type, name, color, points, description, sort_order, is_approximate)
  VALUES (@wh, N'receiving', N'Ingreso de equipos y DM para recepción', N'#FF8000', N'[[83.74,64.52],[85.74,64.52],[85.74,50.82],[83.05,50.82]]', N'Del muelle de la calle a la recepción de equipos y DM (zona 17). Trazado extraído de las hojas de rutas (PN-067 y PN-067-3).', 2, 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_route WHERE id_warehouse = @wh AND name = N'Ingreso de equipos y DM para acondicionamiento')
  INSERT INTO dbo.warehouse_route (id_warehouse, route_type, name, color, points, description, sort_order, is_approximate)
  VALUES (@wh, N'conditioning_inbound', N'Ingreso de equipos y DM para acondicionamiento', N'#5CA63D', N'[[8.71,2.23],[14.47,2.23],[14.47,7.34],[49.53,7.34],[49.53,4.36],[49.84,3.81],[49.84,2.52],[77.41,2.52]]', N'Del muelle de dispositivos médicos a las estanterías de dispositivos y equipos. Trazado extraído de las hojas de rutas (PN-067 y PN-067-3).', 3, 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_route WHERE id_warehouse = @wh AND name = N'Rechazo: de acondicionamiento al área de rechazo')
  INSERT INTO dbo.warehouse_route (id_warehouse, route_type, name, color, points, description, sort_order, is_approximate)
  VALUES (@wh, N'rejection', N'Rechazo: de acondicionamiento al área de rechazo', N'#FF80FF', N'[[82.66,40.18],[82.66,36.37],[82.03,35.73],[82.03,34.47],[48.18,34.47],[48.18,4.36],[26.18,4.36],[26.18,2.46]]', N'De acondicionamiento (zona 14) al área de rechazo (zona 3). Trazado extraído de las hojas de rutas (PN-067 y PN-067-3).', 4, 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_route WHERE id_warehouse = @wh AND name = N'Rechazo: del área de rechazo al muelle')
  INSERT INTO dbo.warehouse_route (id_warehouse, route_type, name, color, points, description, sort_order, is_approximate)
  VALUES (@wh, N'rejection', N'Rechazo: del área de rechazo al muelle', N'#FF80FF', N'[[26.18,2.46],[26.18,4.36],[48.18,4.36],[48.18,8.35],[13.28,8.35],[13.28,2.75],[8.71,2.75]]', N'Del área de rechazo (zona 3) al muelle de dispositivos médicos (zona 1). Trazado extraído de las hojas de rutas (PN-067 y PN-067-3).', 5, 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_route WHERE id_warehouse = @wh AND name = N'Producto terminado (equipos y DM)')
  INSERT INTO dbo.warehouse_route (id_warehouse, route_type, name, color, points, description, sort_order, is_approximate)
  VALUES (@wh, N'finished_goods', N'Producto terminado (equipos y DM)', N'#00C8C8', N'[[82.03,40.18],[82.03,36.65],[81.12,35.73],[81.12,33.67],[48.92,33.67],[48.92,3.3],[77.36,3.3]]', N'De acondicionamiento (zona 14) a las estanterías de dispositivos y equipos. Trazado extraído de las hojas de rutas (PN-067 y PN-067-3).', 6, 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_route WHERE id_warehouse = @wh AND name = N'Personal desde la calle a oficinas')
  INSERT INTO dbo.warehouse_route (id_warehouse, route_type, name, color, points, description, sort_order, is_approximate)
  VALUES (@wh, N'personnel', N'Personal desde la calle a oficinas', N'#00A0A0', N'[[-5.71,59.67],[-5.71,50.17],[2.49,50.17],[2.93,51.81],[18.34,51.81],[18.34,57.07],[16.0,57.07]]', N'Ingreso peatonal a oficinas y servicios (zonas 5 y 6). Trazado extraído de las hojas de rutas (PN-067 y PN-067-3).', 7, 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_route WHERE id_warehouse = @wh AND name = N'Personal desde la calle al ingreso de la planta')
  INSERT INTO dbo.warehouse_route (id_warehouse, route_type, name, color, points, description, sort_order, is_approximate)
  VALUES (@wh, N'personnel', N'Personal desde la calle al ingreso de la planta', N'#00A0A0', N'[[-5.71,59.67],[-5.71,50.17],[-0.6,50.17],[-0.6,62.78],[79.65,62.78],[79.65,56.87],[76.56,56.87],[76.56,61.58],[75.11,61.58],[75.11,58.27]]', N'Por el costado sur hasta el ingreso y salida (zona 16). Trazado extraído de las hojas de rutas (PN-067 y PN-067-3).', 8, 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_route WHERE id_warehouse = @wh AND name = N'Personal al almacén')
  INSERT INTO dbo.warehouse_route (id_warehouse, route_type, name, color, points, description, sort_order, is_approximate)
  VALUES (@wh, N'personnel', N'Personal al almacén', N'#FF0080', N'[[74.82,58.27],[74.82,61.27],[76.24,61.27],[76.24,56.87],[74.72,56.87],[74.72,52.87],[72.53,52.87],[72.53,33.78],[80.56,33.78],[80.56,25.68],[13.85,25.68],[13.85,5.68]]', N'Del ingreso (zona 16) por el pasillo central hasta el muelle de medicamentos. Trazado extraído de las hojas de rutas (PN-067 y PN-067-3).', 9, 0);
IF NOT EXISTS (SELECT 1 FROM dbo.warehouse_route WHERE id_warehouse = @wh AND name = N'Personal a acondicionamiento')
  INSERT INTO dbo.warehouse_route (id_warehouse, route_type, name, color, points, description, sort_order, is_approximate)
  VALUES (@wh, N'personnel', N'Personal a acondicionamiento', N'#D9BF03', N'[[74.54,58.27],[74.54,60.97],[75.91,60.97],[75.91,56.58],[78.84,56.58],[78.84,55.29],[81.87,55.29],[81.87,53.41],[80.81,53.39],[80.81,52.01],[78.91,52.01],[78.91,49.05],[77.9,49.05],[77.9,40.5]]', N'Del ingreso (zona 16) por vestier y lavado de manos (zona 15) a acondicionamiento (zona 14). Trazado extraído de las hojas de rutas (PN-067 y PN-067-3).', 10, 0);

-- Automatic validation ---------------------------------------------------------------------------------
DECLARE @plans INT = (SELECT COUNT(*) FROM dbo.warehouse_plan WHERE id_warehouse = @wh);
DECLARE @zones INT = (SELECT COUNT(*) FROM dbo.warehouse_zone WHERE id_warehouse = @wh);
DECLARE @racks INT = (SELECT COUNT(*) FROM dbo.warehouse_rack WHERE id_warehouse = @wh);
DECLARE @routes INT = (SELECT COUNT(*) FROM dbo.warehouse_route WHERE id_warehouse = @wh);
DECLARE @grants INT = (SELECT COUNT(*) FROM dbo.subprocess_user_company WHERE id_subprocess = @sub);
DECLARE @subs INT = (SELECT COUNT(*) FROM dbo.subprocess WHERE subprocess_url = @url);
IF @plans <> 4 OR @zones <> 17 OR @racks <> 9 OR @routes <> 10 OR @subs <> 1 OR @grants < 1
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53324, N'Seed validation failed: unexpected number of plans, zones, racks, routes or subprocess rows.', 1;
END

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database], @company AS id_company, @sub AS id_subprocess, @wh AS id_warehouse, @plans AS plans, @zones AS zones,
       @racks AS racks, @routes AS routes, @grants AS grants, @@TRANCOUNT AS open_transactions;
