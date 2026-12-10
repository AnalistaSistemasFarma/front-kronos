import 'server-only';
import { Prisma } from '../../app/generated/prisma';
import { prisma } from '../prisma';
import { buildApprovalMovements, isApprovalType, minutesToHoursText, type ApprovalType } from './overtimeApproval';

/**
 * PILOTO ASISTENCIA — consultas sobre el esquema `att` (espejo de CronoSeg cargado en PRUEBAS).
 * El esquema solo existe en PRUEBAS: `isPilotAvailable` lo comprueba antes de cualquier consulta, así en otros ambientes
 * el módulo responde "no disponible" en lugar de fallar. Fechas y horas se formatean en SQL (hora local de Colombia tal
 * como la guarda CronoSeg) para no correrlas por zona horaria.
 * SQL Server 2016 (compat 130): sin STRING_AGG; las listas usan FOR XML PATH.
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

/** Condiciones del filtro general de empleados de CronoSeg (ucFiltroGeneral) sobre el alias `e`. */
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

/** Reporte de marcaciones: mismas 19 columnas y orden que CRS_RPT_Marcacion (IDENTIFICACION, FECHA, HORA). */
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

/** Reporte de agendas: matriz empleado x día con `[CodExportar].` por ausencia y `CodTurno.` por turno, `---` si vacío. */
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

/** Grilla de aprobación de extras (ucExtras): 18 columnas, orden empleado y fecha. */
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
 * Aprobación completa (sin parcial) con la lógica de CronoSeg: actualiza la extra y anota en att.Calculation los
 * movimientos de buildApprovalMovements, todo en una transacción por lote. CronoSeg exige motivo.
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
