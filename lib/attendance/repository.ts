import 'server-only';
import { Prisma } from '../../app/generated/prisma';
import { prisma } from '../prisma';
import { buildApprovalMovements, isApprovalType, minutesToHoursText, type ApprovalType } from './overtimeApproval';

/**
 * ATTENDANCE PILOT - queries over the `att` schema (CronoSeg mirror loaded in the testing database).
 * The schema exists only in testing: `isPilotAvailable` checks it first, so other environments answer "not available"
 * instead of failing. Dates and times are formatted in SQL (Colombia local time, as CronoSeg stores them) to avoid
 * time zone shifts. SQL Server 2016 (compat 130): no STRING_AGG; lists use FOR XML PATH.
 */

export interface EmployeeFilter {
  companyId?: number;
  dependencyId?: number;
  departmentId?: number;
  areaId?: number;
  divisionId?: number;
  costCenterId?: number;
  cityId?: number;
  groupId?: number;
  positionId?: number;
  text?: string;
  onlyActive?: boolean;
}

export interface CatalogItem {
  kind: string;
  id: number;
  name: string;
}

export async function isPilotAvailable(): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ ok: number }>>`SELECT CASE WHEN OBJECT_ID('att.Punch') IS NULL THEN 0 ELSE 1 END AS ok`;
  return rows[0]?.ok === 1;
}

export async function getCatalogs() {
  const units = await prisma.$queryRaw<CatalogItem[]>`
    SELECT kind, id, name FROM att.OrgUnit WHERE active = 1
    UNION ALL SELECT 'company', id, name FROM att.Company
    UNION ALL SELECT 'clock', id, ISNULL(code, '') + ' - ' + ISNULL(name, '') FROM att.Clock
    ORDER BY 1, 3`;
  const sync = await prisma.$queryRaw<Array<{ loadedAt: Date }>>`SELECT MAX(loadedAt) AS loadedAt FROM att.SyncLog`;
  const clocks = await prisma.$queryRaw<Array<{ code: string; name: string }>>`SELECT code, name FROM att.Clock ORDER BY code`;
  return { units, clocks, loadedAt: sync[0]?.loadedAt ?? null };
}

/** CronoSeg general employee filter (ucFiltroGeneral) conditions over alias `e`. */
function employeeConditions(f: EmployeeFilter): Prisma.Sql[] {
  const c: Prisma.Sql[] = [];
  const viaUnit = (kind: string, id?: number) => {
    if (id) c.push(Prisma.sql`EXISTS (SELECT 1 FROM att.EmployeeOrgUnit x WHERE x.employeeId = e.id AND x.kind = ${kind} AND x.orgUnitId = ${id})`);
  };
  if (f.companyId) c.push(Prisma.sql`dep.companyId = ${f.companyId}`);
  if (f.dependencyId) c.push(Prisma.sql`e.dependencyId = ${f.dependencyId}`);
  if (f.positionId) c.push(Prisma.sql`e.positionId = ${f.positionId}`);
  viaUnit('department', f.departmentId);
  viaUnit('area', f.areaId);
  viaUnit('division', f.divisionId);
  viaUnit('costCenter', f.costCenterId);
  viaUnit('city', f.cityId);
  viaUnit('group', f.groupId);
  if (f.text?.trim()) {
    const like = `%${f.text.trim()}%`;
    c.push(Prisma.sql`(e.fullName LIKE ${like} OR e.identification LIKE ${like} OR e.code LIKE ${like})`);
  }
  if (f.onlyActive) c.push(Prisma.sql`e.active = 1`);
  return c;
}

function where(conds: Prisma.Sql[]): Prisma.Sql {
  return conds.length ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;
}

const unitList = (kind: string) => Prisma.sql`STUFF((SELECT ', ' + u.name FROM att.EmployeeOrgUnit x JOIN att.OrgUnit u ON u.kind = x.kind AND u.id = x.orgUnitId
  WHERE x.employeeId = e.id AND x.kind = ${kind} FOR XML PATH('')), 1, 2, '')`;

export const PUNCH_REPORT_COLUMNS = [
  'EMPRESA', 'IDEMPLEADO', 'CODEMPLEADO', 'CODTARJETA', 'IDENTIFICACION', 'EMPLEADO', 'EMAIL', 'FECHA', 'HORA', 'TURNO', 'CARGO',
  'FUNCION', 'RELOJ', 'DEPENDENCIA', 'DEPARTAMENTO', 'AREA', 'DIVISION', 'CENTROCOSTO', 'CIUDAD',
] as const;

/** Punch report: same 19 columns and order as CRS_RPT_Marcacion (IDENTIFICACION, FECHA, HORA). Column names are the CronoSeg export contract. */
export async function getPunchReport(from: string, to: string, f: EmployeeFilter, clockCode?: string) {
  const conds = [Prisma.sql`p.punchedAt >= ${from}`, Prisma.sql`p.punchedAt < DATEADD(day, 1, CAST(${to} AS date))`, ...employeeConditions(f)];
  if (clockCode) conds.push(Prisma.sql`p.clockCode = ${clockCode}`);
  return prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT TOP 20000
      co.name AS EMPRESA, e.id AS IDEMPLEADO, e.code AS CODEMPLEADO, e.cardCode AS CODTARJETA, e.identification AS IDENTIFICACION,
      e.fullName AS EMPLEADO, e.email AS EMAIL, CONVERT(varchar(10), p.punchedAt, 103) AS FECHA, CONVERT(varchar(5), p.punchedAt, 108) AS HORA,
      s.name AS TURNO, pos.name AS CARGO, fn.name AS FUNCION, p.clockCode AS RELOJ, dep.name AS DEPENDENCIA,
      ${unitList('department')} AS DEPARTAMENTO, ${unitList('area')} AS AREA, ${unitList('division')} AS DIVISION,
      ${unitList('costCenter')} AS CENTROCOSTO, ${unitList('city')} AS CIUDAD
    FROM att.Punch p
    JOIN att.Employee e ON e.id = p.employeeId
    LEFT JOIN att.OrgUnit dep ON dep.kind = 'dependency' AND dep.id = e.dependencyId
    LEFT JOIN att.Company co ON co.id = dep.companyId
    LEFT JOIN att.OrgUnit pos ON pos.kind = 'position' AND pos.id = e.positionId
    LEFT JOIN att.Shift s ON s.id = p.shiftId
    LEFT JOIN att.PunchFunction fn ON fn.id = p.functionId
    ${where(conds)}
    ORDER BY e.identification, p.punchedAt`;
}

/** Schedule report: employee x day matrix with `[ExportCode].` per absence, `ShiftCode.` per shift, `---` when empty. */
export async function getScheduleMatrix(from: string, to: string, f: EmployeeFilter) {
  const employees = await prisma.$queryRaw<Array<{ id: number; fullName: string; identification: string }>>`
    SELECT TOP 2000 e.id, e.fullName, e.identification
    FROM att.Employee e LEFT JOIN att.OrgUnit dep ON dep.kind = 'dependency' AND dep.id = e.dependencyId
    ${where([...employeeConditions({ ...f, onlyActive: f.onlyActive ?? true })])}
    ORDER BY e.fullName`;
  const shifts = await prisma.$queryRaw<Array<{ employeeId: number; d: string; code: string }>>`
    SELECT a.employeeId, CONVERT(varchar(10), a.workDate, 23) AS d, ISNULL(s.code, 'INACTIVO(' + CAST(a.shift1Id AS varchar(10)) + ')') AS code
    FROM att.ShiftSchedule a LEFT JOIN att.Shift s ON s.id = a.shift1Id
    WHERE a.workDate BETWEEN ${from} AND ${to} AND a.shift1Id IS NOT NULL`;
  const absences = await prisma.$queryRaw<Array<{ employeeId: number; d: string; code: string }>>`
    SELECT a.employeeId, CONVERT(varchar(10), a.workDate, 23) AS d, ISNULL(n.exportCode, a.absenceCode) AS code
    FROM att.AbsenceSchedule a LEFT JOIN att.Novelty n ON n.id = a.noveltyId
    WHERE a.workDate BETWEEN ${from} AND ${to}`;
  return { employees, shifts, absences };
}

export interface OvertimeFilter extends EmployeeFilter {
  status?: 'pending' | 'decided' | 'all';
}

/** Overtime approval grid (ucExtras): 18 columns, ordered by employee and date. */
export async function getOvertimeList(from: string, to: string, f: OvertimeFilter) {
  const conds = [Prisma.sql`o.startAt >= ${from}`, Prisma.sql`o.startAt < DATEADD(day, 1, CAST(${to} AS date))`, ...employeeConditions(f)];
  if (f.status === 'pending') conds.push(Prisma.sql`o.authorizedAt IS NULL AND o.approvalTypeId IS NULL`);
  if (f.status === 'decided') conds.push(Prisma.sql`o.authorizedAt IS NOT NULL`);
  return prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT TOP 5000
      o.id, o.employeeId, e.identification, e.fullName,
      REPLACE(CONVERT(varchar(10), o.startAt, 111), '/', '.') AS fecha, CONVERT(varchar(5), o.startAt, 108) AS desde,
      CONVERT(varchar(5), o.endAt, 108) AS hasta, o.hoursText AS tiempo, o.minutes,
      r.name AS motivo, c.name AS concepto, c.code AS conceptCode, s.name AS turno, o.approvalTypeId, t.name AS tipoAprobacion,
      CONVERT(varchar(16), o.preApprovedAt, 120) AS preaprobacion, o.preApprovedBy AS preaprobo,
      CONVERT(varchar(16), o.authorizedAt, 120) AS aprobacion, o.approvedBy AS aprobo, o.modifiedBy AS funcionario, o.note AS comentarios
    FROM att.Overtime o
    JOIN att.Employee e ON e.id = o.employeeId
    LEFT JOIN att.OrgUnit dep ON dep.kind = 'dependency' AND dep.id = e.dependencyId
    LEFT JOIN att.Lookup r ON r.kind = 'overtimeReason' AND r.id = o.reasonId
    LEFT JOIN att.Concept c ON c.id = o.conceptId
    LEFT JOIN att.Shift s ON s.id = o.shiftId
    LEFT JOIN att.Lookup t ON t.kind = 'approvalType' AND t.id = o.approvalTypeId
    ${where(conds)}
    ORDER BY e.fullName, o.startAt`;
}

export async function getOvertimeReasons() {
  return prisma.$queryRaw<Array<{ id: number; name: string }>>`SELECT id, name FROM att.Lookup WHERE kind = 'overtimeReason' ORDER BY name`;
}

export interface ApproveRequest {
  ids: number[];
  newType: ApprovalType;
  reasonId?: number | null;
  note?: string;
  user: string;
}

/**
 * Full approval (no partial) with CronoSeg logic: updates the overtime and writes the buildApprovalMovements rows into
 * att.Calculation, in one transaction per batch. CronoSeg requires a reason.
 */
export async function approveOvertime(req: ApproveRequest) {
  if (!isApprovalType(req.newType)) throw new Error('Tipo de aprobación inválido');
  const ids = req.ids.filter((n) => Number.isInteger(n)).slice(0, 500);
  if (!ids.length) return { updated: 0, movements: 0 };
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{
      id: bigint; employeeId: number; workDayId: bigint | null; minutes: number | null; approvalTypeId: number | null;
      authorizedAt: Date | null; reasonId: number | null; shiftId: number | null; costCenterId: number | null;
      conceptCode: string | null; dateKey: number | null; fromTime: string; toTime: string;
    }>>`
      SELECT o.id, o.employeeId, o.workDayId, o.minutes, o.approvalTypeId, o.authorizedAt, o.reasonId, o.shiftId, o.costCenterId,
        c.code AS conceptCode, CAST(CONVERT(char(8), o.startAt, 112) AS int) AS dateKey,
        CONVERT(varchar(5), o.startAt, 108) AS fromTime, CONVERT(varchar(5), o.endAt, 108) AS toTime
      FROM att.Overtime o WITH (UPDLOCK) LEFT JOIN att.Concept c ON c.id = o.conceptId
      WHERE o.id IN (${Prisma.join(ids)})`;
    const concepts = await tx.$queryRaw<Array<{ id: number; code: string }>>`SELECT id, code FROM att.Concept`;
    const conceptId = new Map(concepts.map((c) => [c.code, c.id]));
    let movements = 0;
    for (const o of rows) {
      if (!o.reasonId && !req.reasonId) throw new Error('El motivo de extras es un campo obligatorio.');
      const moves = buildApprovalMovements({
        previousType: isApprovalType(o.approvalTypeId) ? o.approvalTypeId : null,
        previouslyAuthorized: o.authorizedAt !== null,
        newType: req.newType,
        overtimeConcept: o.conceptCode,
        minutes: o.minutes ?? 0,
      });
      const note = req.note?.trim() ?? '';
      await tx.$executeRaw`
        UPDATE att.Overtime SET approvalTypeId = ${req.newType}, reasonId = ISNULL(reasonId, ${req.reasonId ?? null}),
          note = ISNULL(note, '') + ${note}, authorizedAt = SYSDATETIME(), modifiedAt = SYSDATETIME(), modifiedBy = ${req.user},
          approvedBy = ISNULL(NULLIF(approvedBy, ''), ${req.user})
        WHERE id = ${o.id}`;
      for (const mv of moves) {
        await tx.$executeRaw`
          INSERT INTO att.Calculation (id, employeeId, workDayId, dateKey, dayTypeId, fromTime, toTime, conceptId, hoursText, minutes,
            shiftId, costCenterId, overtimeId, modifiedAt, modifiedBy)
          SELECT ISNULL(MAX(id), 0) + 1, ${o.employeeId}, ${o.workDayId}, ${o.dateKey}, NULL, ${o.fromTime}, ${o.toTime},
            ${conceptId.get(mv.conceptCode) ?? null}, ${minutesToHoursText(mv.minutes)}, ${mv.minutes}, ${o.shiftId}, ${o.costCenterId},
            ${mv.linkOvertime ? o.id : null}, SYSDATETIME(), ${req.user}
          FROM att.Calculation WITH (TABLOCKX)`;
        movements++;
      }
    }
    return { updated: rows.length, movements };
  });
}

/** Recent weekly periods (CronoSeg works Monday to Sunday) for the period selector. */
export async function getRecentPeriods() {
  return prisma.$queryRaw<Array<{ id: number; name: string; startDate: string; endDate: string; closed: boolean | null }>>`
    SELECT TOP 20 id, name, CONVERT(varchar(10), startDate, 23) AS startDate, CONVERT(varchar(10), endDate, 23) AS endDate, closed
    FROM att.Period WHERE startDate <= CAST(GETDATE() AS date) AND endDate >= startDate
    ORDER BY startDate DESC`;
}

/** Summary dashboard for a date range and the general employee filter. */
export async function getDashboard(from: string, to: string, f: EmployeeFilter) {
  const emp = employeeConditions(f);
  const empWhere = emp.length ? Prisma.sql`AND ${Prisma.join(emp, ' AND ')}` : Prisma.empty;
  const base = Prisma.sql`JOIN att.Employee e ON e.id = x.employeeId LEFT JOIN att.OrgUnit dep ON dep.kind = 'dependency' AND dep.id = e.dependencyId`;
  const [kpi] = await prisma.$queryRaw<Array<Record<string, number | null>>>`
    SELECT
      (SELECT COUNT(*) FROM att.Punch x ${base} WHERE x.punchedAt >= ${from} AND x.punchedAt < DATEADD(day, 1, CAST(${to} AS date)) ${empWhere}) AS punches,
      (SELECT COUNT(DISTINCT x.employeeId) FROM att.Punch x ${base} WHERE x.punchedAt >= ${from} AND x.punchedAt < DATEADD(day, 1, CAST(${to} AS date)) ${empWhere}) AS employeesPunching,
      (SELECT COUNT(*) FROM att.Employee e LEFT JOIN att.OrgUnit dep ON dep.kind = 'dependency' AND dep.id = e.dependencyId WHERE e.active = 1 ${empWhere}) AS activeEmployees,
      (SELECT COUNT(*) FROM att.Employee e LEFT JOIN att.OrgUnit dep ON dep.kind = 'dependency' AND dep.id = e.dependencyId WHERE e.active = 1 ${empWhere}
         AND NOT EXISTS (SELECT 1 FROM att.Punch p WHERE p.employeeId = e.id AND p.punchedAt >= ${from} AND p.punchedAt < DATEADD(day, 1, CAST(${to} AS date)))) AS activeWithoutPunches,
      (SELECT COUNT(*) FROM att.WorkDay x ${base} WHERE x.inAt >= ${from} AND x.inAt < DATEADD(day, 1, CAST(${to} AS date)) AND x.error LIKE '%?%' ${empWhere}) AS incompleteDays,
      (SELECT COUNT(*) FROM att.Overtime x ${base} WHERE x.startAt >= ${from} AND x.startAt < DATEADD(day, 1, CAST(${to} AS date)) ${empWhere}) AS overtimeCount,
      (SELECT SUM(x.minutes) FROM att.Overtime x ${base} WHERE x.startAt >= ${from} AND x.startAt < DATEADD(day, 1, CAST(${to} AS date)) AND x.approvalTypeId = 1 ${empWhere}) AS approvedMinutes,
      (SELECT SUM(x.minutes) FROM att.Overtime x ${base} WHERE x.startAt >= ${from} AND x.startAt < DATEADD(day, 1, CAST(${to} AS date)) AND x.approvalTypeId = 0 ${empWhere}) AS rejectedMinutes,
      (SELECT SUM(x.minutes) FROM att.Overtime x ${base} WHERE x.startAt >= ${from} AND x.startAt < DATEADD(day, 1, CAST(${to} AS date)) AND x.approvalTypeId IS NULL AND x.authorizedAt IS NULL ${empWhere}) AS pendingMinutes,
      (SELECT COUNT(*) FROM att.Overtime x ${base} WHERE x.approvalTypeId IS NULL AND x.authorizedAt IS NULL ${empWhere}) AS pendingAllTime,
      (SELECT SUM(x.minutes) FROM att.Overtime x ${base} WHERE x.approvalTypeId IS NULL AND x.authorizedAt IS NULL ${empWhere}) AS pendingAllTimeMinutes,
      (SELECT DATEDIFF(day, MIN(x.startAt), GETDATE()) FROM att.Overtime x ${base} WHERE x.approvalTypeId IS NULL AND x.authorizedAt IS NULL ${empWhere}) AS oldestPendingDays`;
  const daily = await prisma.$queryRaw<Array<{ d: string; punches: number; people: number }>>`
    SELECT CONVERT(varchar(10), x.punchedAt, 23) AS d, COUNT(*) AS punches, COUNT(DISTINCT x.employeeId) AS people
    FROM att.Punch x ${base}
    WHERE x.punchedAt >= ${from} AND x.punchedAt < DATEADD(day, 1, CAST(${to} AS date)) ${empWhere}
    GROUP BY CONVERT(varchar(10), x.punchedAt, 23) ORDER BY 1`;
  const overtimeDaily = await prisma.$queryRaw<Array<{ d: string; approved: number; rejected: number; pending: number }>>`
    SELECT CONVERT(varchar(10), x.startAt, 23) AS d,
      SUM(CASE WHEN x.approvalTypeId = 1 THEN x.minutes ELSE 0 END) AS approved,
      SUM(CASE WHEN x.approvalTypeId = 0 THEN x.minutes ELSE 0 END) AS rejected,
      SUM(CASE WHEN x.approvalTypeId IS NULL AND x.authorizedAt IS NULL THEN x.minutes ELSE 0 END) AS pending
    FROM att.Overtime x ${base}
    WHERE x.startAt >= ${from} AND x.startAt < DATEADD(day, 1, CAST(${to} AS date)) ${empWhere}
    GROUP BY CONVERT(varchar(10), x.startAt, 23) ORDER BY 1`;
  const byClock = await prisma.$queryRaw<Array<{ clock: string; punches: number; people: number; lastPunch: string }>>`
    SELECT ISNULL(x.clockCode, '?') AS clock, COUNT(*) AS punches, COUNT(DISTINCT x.employeeId) AS people,
      CONVERT(varchar(16), MAX(x.punchedAt), 120) AS lastPunch
    FROM att.Punch x ${base}
    WHERE x.punchedAt >= ${from} AND x.punchedAt < DATEADD(day, 1, CAST(${to} AS date)) ${empWhere}
    GROUP BY x.clockCode ORDER BY punches DESC`;
  const pendingByDependency = await prisma.$queryRaw<Array<{ dependency: string; count: number; minutes: number; oldestDays: number }>>`
    SELECT TOP 10 ISNULL(dep.name, 'Sin dependencia') AS dependency, COUNT(*) AS count, SUM(x.minutes) AS minutes,
      DATEDIFF(day, MIN(x.startAt), GETDATE()) AS oldestDays
    FROM att.Overtime x ${base}
    WHERE x.approvalTypeId IS NULL AND x.authorizedAt IS NULL ${empWhere}
    GROUP BY dep.name ORDER BY SUM(x.minutes) DESC`;
  const incompleteByEmployee = await prisma.$queryRaw<Array<{ fullName: string; identification: string; days: number }>>`
    SELECT TOP 10 e.fullName, e.identification, COUNT(*) AS days
    FROM att.WorkDay x ${base}
    WHERE x.inAt >= ${from} AND x.inAt < DATEADD(day, 1, CAST(${to} AS date)) AND x.error LIKE '%?%' ${empWhere}
    GROUP BY e.fullName, e.identification ORDER BY COUNT(*) DESC`;
  return { kpi, daily, overtimeDaily, byClock, pendingByDependency, incompleteByEmployee };
}
