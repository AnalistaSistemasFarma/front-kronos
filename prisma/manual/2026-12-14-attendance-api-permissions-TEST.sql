/*
  SEED (TEST ONLY) - attendance tools of the kronos MCP (live read-only CronoSeg data). 2026-12-14. DATABASE: KRONOSDB_PRUEBAS.
  Authorized by Nicolás Rivera, SynerLink project 64 (Cronoseg en synerlink). Additive and idempotent.
  Creates the api_permission codes so they can be granted per API client in SynerLink (Permisos API). Grants nothing.
  Rollback: DELETE FROM dbo.api_permission WHERE code IN (N'attendance_summary', N'attendance_punches', N'attendance_overtime');
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53141, N'Unexpected database: this seed is only for KRONOSDB_PRUEBAS.', 1;
BEGIN TRANSACTION;
IF NOT EXISTS (SELECT 1 FROM dbo.api_permission WHERE code = N'attendance_summary')
  INSERT INTO dbo.api_permission (code, [system], group_label, label, description, active, display_order, access_kind)
  VALUES (N'attendance_summary', N'synerlink', N'Asistencia', N'Resumen de asistencia',
          N'Totales de un rango desde CronoSeg en vivo: marcaciones por reloj, jornadas incompletas y horas extras por estado y reloj. Solo FARMALOGICA S.A.', 1, 1400, N'consulta');
IF NOT EXISTS (SELECT 1 FROM dbo.api_permission WHERE code = N'attendance_punches')
  INSERT INTO dbo.api_permission (code, [system], group_label, label, description, active, display_order, access_kind)
  VALUES (N'attendance_punches', N'synerlink', N'Asistencia', N'Marcaciones',
          N'Marcaciones de CronoSeg en vivo con el reloj biométrico de cada hora. Máximo 31 días y 2000 filas. Solo FARMALOGICA S.A.', 1, 1410, N'consulta');
IF NOT EXISTS (SELECT 1 FROM dbo.api_permission WHERE code = N'attendance_overtime')
  INSERT INTO dbo.api_permission (code, [system], group_label, label, description, active, display_order, access_kind)
  VALUES (N'attendance_overtime', N'synerlink', N'Asistencia', N'Horas extras',
          N'Horas extras de CronoSeg en vivo con estado, concepto, aprobador y reloj de la jornada. Máximo 62 días y 3000 filas. Solo FARMALOGICA S.A.', 1, 1420, N'consulta');
IF (SELECT COUNT(*) FROM dbo.api_permission WHERE code IN (N'attendance_summary', N'attendance_punches', N'attendance_overtime')) <> 3
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53142, N'Validation failed: expected 3 attendance permissions.', 1;
END
COMMIT TRANSACTION;
PRINT 'attendance api_permission codes ready';
