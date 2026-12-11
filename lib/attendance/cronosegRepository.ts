import 'server-only';
import { Prisma } from '../../app/generated/prisma';
import { cronosegQuery } from './cronosegSource';
import type { EmployeeFilter, OvertimeFilter } from './repository';

/**
 * ATTENDANCE PILOT - same reads as repository.ts but straight from the live CronoSeg tables (read only).
 * Result shapes match repository.ts so the API and the screens do not change. Dates go as 'YYYYMMDD' strings
 * because that literal is unambiguous whatever the SQL login language is.
 */

const ymd = (iso: string) => iso.replace(/-/g, '');

const RELATION: Record<string, [string, string]> = {
  department: ['crsEmpleadoDepartamento', 'IdDepartamento'],
  area: ['crsEmpleadoArea', 'IdArea'],
  division: ['crsEmpleadoDivision', 'IdDivision'],
  costCenter: ['crsEmpleadoCentroCosto', 'IdCentroCosto'],
  city: ['crsEmpleadoCiudad', 'IdCiudad'],
  group: ['crsEmpleadoGrupo', 'IdGrupo'],
};

/** General employee filter over alias `e` (crsEmpleado) and `dep` (crsDependencia). */
function employeeConditions(f: EmployeeFilter): Prisma.Sql[] {
  const c: Prisma.Sql[] = [];
  const viaRelation = (kind: string, id?: number) => {
    if (!id) return;
    const [table, column] = RELATION[kind];
    c.push(Prisma.sql`EXISTS (SELECT 1 FROM dbo.${Prisma.raw(table)} x WHERE x.IdEmpleado = e.IdEmpleado AND x.${Prisma.raw(column)} = ${id})`);
  };
  if (f.companyId) c.push(Prisma.sql`dep.IdEmpresa = ${f.companyId}`);
  if (f.dependencyId) c.push(Prisma.sql`e.IdDependencia = ${f.dependencyId}`);
  if (f.positionId) c.push(Prisma.sql`e.IdCargo = ${f.positionId}`);
  viaRelation('department', f.departmentId);
  viaRelation('area', f.areaId);
  viaRelation('division', f.divisionId);
  viaRelation('costCenter', f.costCenterId);
  viaRelation('city', f.cityId);
  viaRelation('group', f.groupId);
  if (f.text?.trim()) {
    const like = `%${f.text.trim()}%`;
    c.push(Prisma.sql`(e.NombreCompleto LIKE ${like} OR e.Identificacion LIKE ${like} OR e.CodEmpleado LIKE ${like})`);
  }
  if (f.onlyActive) c.push(Prisma.sql`e.Activo = 1`);
  return c;
}

const and = (conds: Prisma.Sql[]) => (conds.length ? Prisma.sql`AND ${Prisma.join(conds, ' AND ')}` : Prisma.empty);

const EMP = Prisma.sql`JOIN dbo.crsEmpleado e ON e.IdEmpleado = x.IdEmpleado LEFT JOIN dbo.crsDependencia dep ON dep.IdDependencia = e.IdDependencia`;

const unitList = (kind: string) => {
  const [table, column] = RELATION[kind];
  const master: Record<string, [string, string]> = {
    department: ['crsDepartamento', 'IdDepartamento'],
    area: ['crsArea', 'IdArea'],
    division: ['crsDivision', 'IdDivision'],
    costCenter: ['crsCentroCosto', 'IdCentroCosto'],
    city: ['crsCiudad', 'IdCiudad'],
  };
  const [mt, mc] = master[kind];
  return Prisma.sql`STUFF((SELECT ', ' + u.Nombre FROM dbo.${Prisma.raw(table)} r JOIN dbo.${Prisma.raw(mt)} u ON u.${Prisma.raw(mc)} = r.${Prisma.raw(column)}
    WHERE r.IdEmpleado = e.IdEmpleado FOR XML PATH('')), 1, 2, '')`;
};

export async function getCatalogs() {
  const units = await cronosegQuery<{ kind: string; id: number; name: string }>(Prisma.sql`
    SELECT 'dependency' AS kind, IdDependencia AS id, Nombre AS name FROM dbo.crsDependencia WHERE Activo = 1
    UNION ALL SELECT 'department', IdDepartamento, Nombre FROM dbo.crsDepartamento WHERE Activo = 1
    UNION ALL SELECT 'area', IdArea, Nombre FROM dbo.crsArea WHERE Activo = 1
    UNION ALL SELECT 'division', IdDivision, Nombre FROM dbo.crsDivision WHERE Activo = 1
    UNION ALL SELECT 'costCenter', IdCentroCosto, Nombre FROM dbo.crsCentroCosto WHERE Activo = 1
    UNION ALL SELECT 'city', IdCiudad, Nombre FROM dbo.crsCiudad WHERE Activo = 1
    UNION ALL SELECT 'group', IdGrupo, Nombre FROM dbo.crsGrupo WHERE Activo = 1
    UNION ALL SELECT 'position', IdCargo, Nombre FROM dbo.crsCargo WHERE Activo = 1
    UNION ALL SELECT 'company', IdEmpresa, Nombre FROM dbo.sklEmpresa
    ORDER BY 1, 3`);
  const clocks = await cronosegQuery<{ code: string; name: string }>(Prisma.sql`SELECT Codigo AS code, Nombre AS name FROM dbo.crsReloj ORDER BY Codigo`);
  return { units, clocks, loadedAt: new Date().toISOString(), live: true };
}

/** Weekly periods. Some CronoSeg rows have a mistyped end (e.g. 2023 for a 2026 week): then the week ends 6 days later. */
export async function getRecentPeriods() {
  return cronosegQuery(Prisma.sql`
    SELECT TOP 20 IdPeriodo AS id, Nombre AS name,
      CONVERT(varchar(10), CONVERT(date, CONVERT(char(8), Inicia)), 23) AS startDate,
      CONVERT(varchar(10), CASE WHEN Finaliza >= Inicia AND Finaliza < 21000101 THEN CONVERT(date, CONVERT(char(8), Finaliza))
        ELSE DATEADD(day, 6, CONVERT(date, CONVERT(char(8), Inicia))) END, 23) AS endDate,
      Cerrado AS closed
    FROM dbo.crsPeriodo
    WHERE Inicia <= CAST(CONVERT(char(8), GETDATE(), 112) AS int) AND Inicia > 20000101
    ORDER BY Inicia DESC`);
}

export async function getOvertimeReasons() {
  return cronosegQuery(Prisma.sql`SELECT IdMotivoExtra AS id, Nombre AS name FROM dbo.crsMotivoExtra ORDER BY Nombre`);
}

export async function getPunchReport(from: string, to: string, f: EmployeeFilter, clockCode?: string) {
  const conds = [...employeeConditions(f)];
  if (clockCode) conds.push(Prisma.sql`x.Reloj = ${clockCode}`);
  return cronosegQuery(Prisma.sql`
    SELECT TOP 20000
      co.Nombre AS EMPRESA, e.IdEmpleado AS IDEMPLEADO, e.CodEmpleado AS CODEMPLEADO, e.CodTarjeta AS CODTARJETA, e.Identificacion AS IDENTIFICACION,
      e.NombreCompleto AS EMPLEADO, e.Email AS EMAIL, CONVERT(varchar(10), x.Fecha, 103) AS FECHA, CONVERT(varchar(5), x.Fecha, 108) AS HORA,
      s.Nombre AS TURNO, pos.Nombre AS CARGO, fn.Nombre AS FUNCION, x.Reloj AS RELOJ, dep.Nombre AS DEPENDENCIA,
      ${unitList('department')} AS DEPARTAMENTO, ${unitList('area')} AS AREA, ${unitList('division')} AS DIVISION,
      ${unitList('costCenter')} AS CENTROCOSTO, ${unitList('city')} AS CIUDAD
    FROM dbo.crsMarcacion x ${EMP}
    LEFT JOIN dbo.sklEmpresa co ON co.IdEmpresa = dep.IdEmpresa
    LEFT JOIN dbo.crsCargo pos ON pos.IdCargo = e.IdCargo
    LEFT JOIN dbo.crsTurno s ON s.IdTurno = x.IdTurno
    LEFT JOIN dbo.crsFuncion fn ON fn.IdFuncion = x.IdFuncion
    WHERE x.Fecha >= ${ymd(from)} AND x.Fecha < DATEADD(day, 1, CAST(${ymd(to)} AS datetime)) ${and(conds)}
    ORDER BY e.Identificacion, x.Fecha`);
}

export async function getScheduleMatrix(from: string, to: string, f: EmployeeFilter) {
  const empConds = employeeConditions({ ...f, onlyActive: f.onlyActive ?? true });
  const employees = await cronosegQuery<{ id: number; fullName: string; identification: string }>(Prisma.sql`
    SELECT TOP 2000 e.IdEmpleado AS id, e.NombreCompleto AS fullName, e.Identificacion AS identification
    FROM dbo.crsEmpleado e LEFT JOIN dbo.crsDependencia dep ON dep.IdDependencia = e.IdDependencia
    WHERE 1 = 1 ${and(empConds)}
    ORDER BY e.NombreCompleto`);
  const a = Number(ymd(from));
  const b = Number(ymd(to));
  const shifts = await cronosegQuery<{ employeeId: number; d: string; code: string }>(Prisma.sql`
    SELECT x.IdEmpleado AS employeeId, CONVERT(varchar(10), CONVERT(date, CONVERT(char(8), x.Fecha)), 23) AS d,
      ISNULL(s.CodTurno, 'INACTIVO(' + CAST(x.IdTurno1 AS varchar(10)) + ')') AS code
    FROM dbo.crsAgendaTurno x LEFT JOIN dbo.crsTurno s ON s.IdTurno = x.IdTurno1
    WHERE x.Fecha BETWEEN ${a} AND ${b} AND x.IdTurno1 IS NOT NULL`);
  const absences = await cronosegQuery<{ employeeId: number; d: string; code: string }>(Prisma.sql`
    SELECT x.IdEmpleado AS employeeId, CONVERT(varchar(10), CONVERT(date, CONVERT(char(8), x.Fecha)), 23) AS d,
      ISNULL(n.CodExportar, x.CodigoAusencia) AS code
    FROM dbo.crsAgendaAusencia x LEFT JOIN dbo.crsNovedad n ON n.IdNovedad = x.IdNovedad
    WHERE x.Fecha BETWEEN ${a} AND ${b}`);
  return { employees, shifts, absences };
}

export async function getOvertimeList(from: string, to: string, f: OvertimeFilter) {
  const conds = [...employeeConditions(f)];
  if (f.status === 'pending') conds.push(Prisma.sql`x.FechaAutorizacion IS NULL AND x.IdTipoAprobacion IS NULL`);
  if (f.status === 'decided') conds.push(Prisma.sql`x.FechaAutorizacion IS NOT NULL`);
  return cronosegQuery(Prisma.sql`
    SELECT TOP 5000
      x.IdExtra AS id, x.IdEmpleado AS employeeId, e.Identificacion AS identification, e.NombreCompleto AS fullName,
      REPLACE(CONVERT(varchar(10), x.FechaIni, 111), '/', '.') AS date, CONVERT(varchar(5), x.FechaIni, 108) AS fromTime,
      CONVERT(varchar(5), x.FechaFin, 108) AS toTime, x.Tiempo_H AS duration, x.Minutos AS minutes,
      r.Nombre AS reason, c.Nombre AS concept, c.CodConcepto AS conceptCode, s.Nombre AS shift, x.IdTipoAprobacion AS approvalTypeId,
      t.Nombre AS approvalTypeName, CONVERT(varchar(16), x.FechaPreAprobacion, 120) AS preApprovedAt, x.UsuarioPreAprobacion AS preApprovedBy,
      CONVERT(varchar(16), x.FechaAutorizacion, 120) AS approvedAt, x.UsuarioAprobacion AS approvedBy, x.UsuarioModificacion AS modifiedBy,
      x.Texto AS comments
    FROM dbo.crsExtra x ${EMP}
    LEFT JOIN dbo.crsMotivoExtra r ON r.IdMotivoExtra = x.IdMotivo
    LEFT JOIN dbo.crsConcepto c ON c.IdConcepto = x.IdConcepto
    LEFT JOIN dbo.crsTurno s ON s.IdTurno = x.IdTurno
    LEFT JOIN dbo.crsTipoAprobacion t ON t.IdTipoAprobacion = x.IdTipoAprobacion
    WHERE x.FechaIni >= ${ymd(from)} AND x.FechaIni < DATEADD(day, 1, CAST(${ymd(to)} AS datetime)) ${and(conds)}
    ORDER BY e.NombreCompleto, x.FechaIni`);
}

export async function getDashboard(from: string, to: string, f: EmployeeFilter) {
  const emp = and(employeeConditions(f));
  const a = ymd(from);
  const b = ymd(to);
  const inRange = (col: string) => Prisma.sql`x.${Prisma.raw(col)} >= ${a} AND x.${Prisma.raw(col)} < DATEADD(day, 1, CAST(${b} AS datetime))`;
  const pending = Prisma.sql`x.IdTipoAprobacion IS NULL AND x.FechaAutorizacion IS NULL`;
  const year = Prisma.sql`x.FechaIni >= DATEFROMPARTS(YEAR(GETDATE()), 1, 1)`;
  const [kpi] = await cronosegQuery<Record<string, number | null>>(Prisma.sql`
    SELECT
      (SELECT COUNT(*) FROM dbo.crsMarcacion x ${EMP} WHERE ${inRange('Fecha')} ${emp}) AS punches,
      (SELECT COUNT(DISTINCT x.IdEmpleado) FROM dbo.crsMarcacion x ${EMP} WHERE ${inRange('Fecha')} ${emp}) AS employeesPunching,
      (SELECT COUNT(*) FROM dbo.crsEmpleado e LEFT JOIN dbo.crsDependencia dep ON dep.IdDependencia = e.IdDependencia WHERE e.Activo = 1 ${emp}) AS activeEmployees,
      (SELECT COUNT(*) FROM dbo.crsEmpleado e LEFT JOIN dbo.crsDependencia dep ON dep.IdDependencia = e.IdDependencia WHERE e.Activo = 1 ${emp}
         AND NOT EXISTS (SELECT 1 FROM dbo.crsMarcacion p WHERE p.IdEmpleado = e.IdEmpleado AND p.Fecha >= ${a} AND p.Fecha < DATEADD(day, 1, CAST(${b} AS datetime)))) AS activeWithoutPunches,
      (SELECT COUNT(*) FROM dbo.crsJornada x ${EMP} WHERE ${inRange('FechaE')} AND x.Error LIKE '%?%' ${emp}) AS incompleteDays,
      (SELECT COUNT(*) FROM dbo.crsExtra x ${EMP} WHERE ${inRange('FechaIni')} ${emp}) AS overtimeCount,
      (SELECT SUM(x.Minutos) FROM dbo.crsExtra x ${EMP} WHERE ${inRange('FechaIni')} AND x.IdTipoAprobacion = 1 ${emp}) AS approvedMinutes,
      (SELECT SUM(x.Minutos) FROM dbo.crsExtra x ${EMP} WHERE ${inRange('FechaIni')} AND x.IdTipoAprobacion = 0 ${emp}) AS rejectedMinutes,
      (SELECT SUM(x.Minutos) FROM dbo.crsExtra x ${EMP} WHERE ${inRange('FechaIni')} AND ${pending} ${emp}) AS pendingMinutes,
      (SELECT COUNT(*) FROM dbo.crsExtra x ${EMP} WHERE ${year} AND ${pending} ${emp}) AS pendingAllTime,
      (SELECT SUM(x.Minutos) FROM dbo.crsExtra x ${EMP} WHERE ${year} AND ${pending} ${emp}) AS pendingAllTimeMinutes,
      (SELECT DATEDIFF(day, MIN(x.FechaIni), GETDATE()) FROM dbo.crsExtra x ${EMP} WHERE ${year} AND ${pending} ${emp}) AS oldestPendingDays`);
  const daily = await cronosegQuery(Prisma.sql`
    SELECT CONVERT(varchar(10), x.Fecha, 23) AS d, COUNT(*) AS punches, COUNT(DISTINCT x.IdEmpleado) AS people
    FROM dbo.crsMarcacion x ${EMP} WHERE ${inRange('Fecha')} ${emp}
    GROUP BY CONVERT(varchar(10), x.Fecha, 23) ORDER BY 1`);
  const overtimeDaily = await cronosegQuery(Prisma.sql`
    SELECT CONVERT(varchar(10), x.FechaIni, 23) AS d,
      SUM(CASE WHEN x.IdTipoAprobacion = 1 THEN x.Minutos ELSE 0 END) AS approved,
      SUM(CASE WHEN x.IdTipoAprobacion = 0 THEN x.Minutos ELSE 0 END) AS rejected,
      SUM(CASE WHEN ${pending} THEN x.Minutos ELSE 0 END) AS pending
    FROM dbo.crsExtra x ${EMP} WHERE ${inRange('FechaIni')} ${emp}
    GROUP BY CONVERT(varchar(10), x.FechaIni, 23) ORDER BY 1`);
  const byClock = await cronosegQuery(Prisma.sql`
    SELECT ISNULL(x.Reloj, '?') AS clock, COUNT(*) AS punches, COUNT(DISTINCT x.IdEmpleado) AS people,
      CONVERT(varchar(16), MAX(x.Fecha), 120) AS lastPunch
    FROM dbo.crsMarcacion x ${EMP} WHERE ${inRange('Fecha')} ${emp}
    GROUP BY x.Reloj ORDER BY punches DESC`);
  const pendingByDependency = await cronosegQuery(Prisma.sql`
    SELECT TOP 10 ISNULL(dep.Nombre, 'Sin dependencia') AS dependency, COUNT(*) AS count, SUM(x.Minutos) AS minutes,
      DATEDIFF(day, MIN(x.FechaIni), GETDATE()) AS oldestDays
    FROM dbo.crsExtra x ${EMP} WHERE ${year} AND ${pending} ${emp}
    GROUP BY dep.Nombre ORDER BY SUM(x.Minutos) DESC`);
  const incompleteByEmployee = await cronosegQuery(Prisma.sql`
    SELECT TOP 10 e.NombreCompleto AS fullName, e.Identificacion AS identification, COUNT(*) AS days
    FROM dbo.crsJornada x ${EMP} WHERE ${inRange('FechaE')} AND x.Error LIKE '%?%' ${emp}
    GROUP BY e.NombreCompleto, e.Identificacion ORDER BY COUNT(*) DESC`);
  return { kpi, daily, overtimeDaily, byClock, pendingByDependency, incompleteByEmployee };
}
