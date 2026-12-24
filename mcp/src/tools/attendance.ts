/**
 * Attendance tools (CronoSeg replacement pilot, project 64; Nicolás Rivera 2026-12-14).
 *
 *   attendance_summary  (READ) - period totals: punches, people, incomplete days, overtime by status and by clock.
 *   attendance_punches  (READ) - punches with the clock (biometric device) each time came from.
 *   attendance_overtime (READ) - overtime with status, concept and the clock of the work day it came from.
 *
 * Source: the live CronoSeg database (CRONOSEG on SERFARMA03), read only. Connection from ATT_CRONOSEG_SERVER /
 * _DATABASE / _USER / _PASSWORD in the server .env; every statement passes assertReadOnlySql.
 * CronoSeg only holds FARMALOGICA S.A. people, so the key must reach that company (or all companies).
 * Registered ONLY for keys that list each tool in allowedTools (default off).
 * The answers never carry the national id of a person; it is only a filter.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AuditLogger } from '../audit.js';
import type { AuthScope } from '../auth.js';
import { PrismaClient } from '../../../app/generated/prisma/index.js';
import { Prisma } from '../db.js';
import { assertReadOnlySql } from '../readonly.js';

export const ATTENDANCE_TOOLS = ['attendance_summary', 'attendance_punches', 'attendance_overtime'] as const;

/** SynerLink company that owns the CronoSeg data. */
export const ATTENDANCE_COMPANY_NAME = 'FARMALOGICA S.A.';

/**
 * Clock code -> name/site. CronoSeg's own clock catalog is wrong (it lists HandPunch devices with other codes);
 * names come from the UNIS terminal list (Virdi) and the Adceda downloader (ZKTeco). Talento Humano confirms them.
 */
export const CLOCK_NAMES: Record<string, string> = {
  '2': 'Planta 1 (Virdi)',
  '3': 'Planta 2 (Virdi)',
  '4': 'Acondicionamiento Ryan (Virdi)',
  '6': 'Celta (Virdi)',
  '12': 'ZKTeco 12',
  '15': 'ZKTeco 15',
};

export function clockName(code: unknown): string {
  const c = code === null || code === undefined ? '' : String(code).trim();
  return CLOCK_NAMES[c] ?? (c ? `Reloj ${c}` : 'Sin reloj');
}

interface Ctx {
  scope: AuthScope;
  audit: AuditLogger;
  /** Company id of FARMALOGICA S.A. in SynerLink (resolved by the caller; tests inject it). */
  resolveCompanyId?: () => Promise<number | null>;
  /** Injected in tests. */
  client?: Pick<PrismaClient, '$queryRaw'>;
}

let cronosegClient: PrismaClient | undefined;

function braces(v: string): string {
  return `{${v.replace(/}/g, '}}')}}`;
}

export function cronosegUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const server = env.ATT_CRONOSEG_SERVER?.trim();
  const user = env.ATT_CRONOSEG_USER?.trim();
  const password = env.ATT_CRONOSEG_PASSWORD ?? '';
  if (!server || !user) return null;
  const [host, port] = server.split(',');
  const db = env.ATT_CRONOSEG_DATABASE?.trim() || 'CRONOSEG';
  return `sqlserver://${host}:${port || '1433'};database=${db};user=${braces(user)};password=${braces(password)};encrypt=false;trustServerCertificate=true;applicationName=kronos-mcp-attendance`;
}

function client(ctx: Ctx): Pick<PrismaClient, '$queryRaw'> {
  if (ctx.client) return ctx.client;
  if (!cronosegClient) {
    const url = cronosegUrl();
    if (!url) throw new Error('La conexión a CronoSeg no está configurada en este servidor.');
    cronosegClient = new PrismaClient({ datasources: { db: { url } } });
  }
  return cronosegClient;
}

async function read<T>(ctx: Ctx, query: Prisma.Sql): Promise<T[]> {
  assertReadOnlySql(query.sql);
  return client(ctx).$queryRaw<T[]>(query);
}

function textResult(data: unknown, isError = false) {
  return { ...(isError ? { isError: true } : {}), content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? Number(v) : v), 2) }] };
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use AAAA-MM-DD');
const ymd = (iso: string) => iso.replace(/-/g, '');

export function checkRange(from: string, to: string, maxDays = 62): void {
  const a = new Date(`${from}T00:00:00Z`).getTime();
  const b = new Date(`${to}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || a > b) throw new Error('Rango de fechas inválido.');
  if ((b - a) / 86_400_000 > maxDays) throw new Error(`El rango máximo es de ${maxDays} días.`);
}

async function canReachCompany(ctx: Ctx): Promise<boolean> {
  if (ctx.scope.allCompanies) return true;
  const id = ctx.resolveCompanyId ? await ctx.resolveCompanyId() : null;
  return id !== null && ctx.scope.companyIds.includes(id);
}

const employeeArgs = {
  identification: z.string().trim().max(30).optional().describe('Cédula exacta del empleado.'),
  name: z.string().trim().max(80).optional().describe('Parte del nombre del empleado.'),
  clock: z.string().trim().max(10).optional().describe('Código del reloj: 2 Planta 1, 3 Planta 2, 4 Acondicionamiento Ryan, 6 Celta, 15 ZKTeco.'),
};

function employeeFilter(args: { identification?: string; name?: string }): Prisma.Sql {
  const c: Prisma.Sql[] = [];
  if (args.identification) c.push(Prisma.sql`e.Identificacion = ${args.identification}`);
  if (args.name) c.push(Prisma.sql`e.NombreCompleto LIKE ${`%${args.name}%`}`);
  return c.length ? Prisma.sql`AND ${Prisma.join(c, ' AND ')}` : Prisma.empty;
}

export function registerAttendanceTools(server: McpServer, ctx: Ctx): void {
  const allowed = new Set(ctx.scope.allowedTools ?? []);
  const base = (tool: string, params: unknown) => ({
    ts: new Date().toISOString(),
    agent: ctx.scope.agent,
    role: ctx.scope.role,
    companyIds: ctx.scope.companyIds,
    tool,
    params,
  });
  const guarded = (tool: string, fn: (args: Record<string, unknown>) => Promise<{ result: unknown; rows: number }>) =>
    async (args: Record<string, unknown>) => {
      const audit = base(tool, args);
      try {
        if (!(await canReachCompany(ctx))) {
          await ctx.audit.log({ ...audit, outcome: 'denied', error: 'company out of scope' });
          return textResult(`La llave no tiene alcance sobre ${ATTENDANCE_COMPANY_NAME}, que es la empresa de los datos de CronoSeg.`, true);
        }
        const { result, rows } = await fn(args);
        await ctx.audit.log({ ...audit, outcome: 'ok', rows });
        return textResult(result);
      } catch (err) {
        await ctx.audit.log({ ...audit, outcome: 'error', error: (err as Error).message });
        return textResult((err as Error).message, true);
      }
    };

  if (allowed.has('attendance_summary')) {
    server.tool(
      'attendance_summary',
      'Asistencia (LECTURA, CronoSeg en vivo). Totales de un rango (máx. 62 días): marcaciones y personas por reloj, jornadas incompletas y horas extras por estado (aprobadas, no aprobadas, pendientes) y por reloj.',
      { from: isoDate.describe('Desde (AAAA-MM-DD).'), to: isoDate.describe('Hasta (AAAA-MM-DD).') },
      guarded('attendance_summary', async (args) => {
        const from = String(args.from);
        const to = String(args.to);
        checkRange(from, to);
        const a = ymd(from);
        const b = ymd(to);
        const punches = await read<{ clock: string; punches: number; people: number }>(ctx, Prisma.sql`
          SELECT ISNULL(m.Reloj, '') AS clock, COUNT(*) AS punches, COUNT(DISTINCT m.IdEmpleado) AS people
          FROM dbo.crsMarcacion m WITH (NOLOCK)
          WHERE m.Fecha >= ${a} AND m.Fecha < DATEADD(day, 1, CAST(${b} AS datetime))
          GROUP BY m.Reloj`);
        const [days] = await read<{ workDays: number; incomplete: number }>(ctx, Prisma.sql`
          SELECT COUNT(*) AS workDays, SUM(CASE WHEN j.Error LIKE '%?%' THEN 1 ELSE 0 END) AS incomplete
          FROM dbo.crsJornada j WITH (NOLOCK)
          WHERE j.FechaE >= ${a} AND j.FechaE < DATEADD(day, 1, CAST(${b} AS datetime))`);
        const overtime = await read<{ clock: string | null; status: string; count: number; minutes: number }>(ctx, Prisma.sql`
          SELECT k.Reloj AS clock,
            CASE WHEN x.IdTipoAprobacion = 1 THEN 'aprobada' WHEN x.IdTipoAprobacion = 0 THEN 'no aprobada'
                 WHEN x.IdTipoAprobacion IS NULL AND x.FechaAutorizacion IS NULL THEN 'pendiente' ELSE 'otra' END AS status,
            COUNT(*) AS count, SUM(x.Minutos) AS minutes
          FROM dbo.crsExtra x WITH (NOLOCK)
          OUTER APPLY (SELECT TOP 1 mm.Reloj FROM dbo.crsMarcacion mm WITH (NOLOCK) WHERE mm.IdJornada = x.IdJornada ORDER BY mm.Fecha) k
          WHERE x.FechaIni >= ${a} AND x.FechaIni < DATEADD(day, 1, CAST(${b} AS datetime))
          GROUP BY k.Reloj,
            CASE WHEN x.IdTipoAprobacion = 1 THEN 'aprobada' WHEN x.IdTipoAprobacion = 0 THEN 'no aprobada'
                 WHEN x.IdTipoAprobacion IS NULL AND x.FechaAutorizacion IS NULL THEN 'pendiente' ELSE 'otra' END`);
        return {
          rows: punches.length + overtime.length,
          result: {
            company: ATTENDANCE_COMPANY_NAME,
            from,
            to,
            punchesByClock: punches.map((p) => ({ clock: p.clock, clockName: clockName(p.clock), punches: Number(p.punches), people: Number(p.people) })),
            workDays: Number(days?.workDays ?? 0),
            incompleteWorkDays: Number(days?.incomplete ?? 0),
            overtimeByClockAndStatus: overtime.map((o) => ({
              clock: o.clock,
              clockName: clockName(o.clock),
              status: o.status,
              count: Number(o.count),
              hours: Math.round((Number(o.minutes ?? 0) / 60) * 100) / 100,
            })),
          },
        };
      }),
    );
  }

  if (allowed.has('attendance_punches')) {
    server.tool(
      'attendance_punches',
      'Asistencia (LECTURA, CronoSeg en vivo). Marcaciones de un rango (máx. 31 días) con el reloj biométrico de donde salió cada hora. Filtre por cédula, nombre o reloj. Máximo 2000 filas.',
      { from: isoDate.describe('Desde (AAAA-MM-DD).'), to: isoDate.describe('Hasta (AAAA-MM-DD).'), ...employeeArgs },
      guarded('attendance_punches', async (args) => {
        const from = String(args.from);
        const to = String(args.to);
        checkRange(from, to, 31);
        const clock = args.clock ? Prisma.sql`AND m.Reloj = ${String(args.clock)}` : Prisma.empty;
        const rows = await read<Record<string, unknown>>(ctx, Prisma.sql`
          SELECT TOP 2000 e.NombreCompleto AS name,
            CONVERT(varchar(10), m.Fecha, 23) AS date, CONVERT(varchar(5), m.Fecha, 108) AS time,
            m.Reloj AS clock, f.Nombre AS punchFunction, t.Nombre AS shift
          FROM dbo.crsMarcacion m WITH (NOLOCK)
          JOIN dbo.crsEmpleado e WITH (NOLOCK) ON e.IdEmpleado = m.IdEmpleado
          LEFT JOIN dbo.crsFuncion f WITH (NOLOCK) ON f.IdFuncion = m.IdFuncion
          LEFT JOIN dbo.crsTurno t WITH (NOLOCK) ON t.IdTurno = m.IdTurno
          WHERE m.Fecha >= ${ymd(from)} AND m.Fecha < DATEADD(day, 1, CAST(${ymd(to)} AS datetime))
            ${employeeFilter(args as { identification?: string; name?: string })} ${clock}
          ORDER BY e.NombreCompleto, m.Fecha`);
        return {
          rows: rows.length,
          result: { company: ATTENDANCE_COMPANY_NAME, from, to, count: rows.length, truncated: rows.length === 2000, punches: rows.map((r) => ({ ...r, clockName: clockName(r.clock) })) },
        };
      }),
    );
  }

  if (allowed.has('attendance_overtime')) {
    server.tool(
      'attendance_overtime',
      'Asistencia (LECTURA, CronoSeg en vivo). Horas extras de un rango (máx. 62 días) con estado, concepto, motivo, quién aprobó y el reloj de la jornada de donde salieron (para cuadres por empresa o sede). Máximo 3000 filas.',
      {
        from: isoDate.describe('Desde (AAAA-MM-DD).'),
        to: isoDate.describe('Hasta (AAAA-MM-DD).'),
        status: z.enum(['pending', 'approved', 'rejected', 'all']).optional().describe('Estado (por defecto all).'),
        ...employeeArgs,
      },
      guarded('attendance_overtime', async (args) => {
        const from = String(args.from);
        const to = String(args.to);
        checkRange(from, to);
        const status = String(args.status ?? 'all');
        const st =
          status === 'pending' ? Prisma.sql`AND x.IdTipoAprobacion IS NULL AND x.FechaAutorizacion IS NULL`
          : status === 'approved' ? Prisma.sql`AND x.IdTipoAprobacion = 1`
          : status === 'rejected' ? Prisma.sql`AND x.IdTipoAprobacion = 0`
          : Prisma.empty;
        const clock = args.clock ? Prisma.sql`AND k.Reloj = ${String(args.clock)}` : Prisma.empty;
        const rows = await read<Record<string, unknown>>(ctx, Prisma.sql`
          SELECT TOP 3000 x.IdExtra AS id, e.NombreCompleto AS name,
            CONVERT(varchar(10), x.FechaIni, 23) AS date, CONVERT(varchar(5), x.FechaIni, 108) AS fromTime,
            CONVERT(varchar(5), x.FechaFin, 108) AS toTime, x.Minutos AS minutes, c.CodConcepto AS conceptCode, c.Nombre AS concept,
            r.Nombre AS reason, ta.Nombre AS approvalType, CONVERT(varchar(16), x.FechaAutorizacion, 120) AS approvedAt,
            CASE WHEN x.UsuarioAprobacion LIKE '%[0-9][0-9][0-9][0-9][0-9][0-9]%' THEN NULL ELSE x.UsuarioAprobacion END AS approvedBy, k.Reloj AS clock
          FROM dbo.crsExtra x WITH (NOLOCK)
          JOIN dbo.crsEmpleado e WITH (NOLOCK) ON e.IdEmpleado = x.IdEmpleado
          LEFT JOIN dbo.crsConcepto c WITH (NOLOCK) ON c.IdConcepto = x.IdConcepto
          LEFT JOIN dbo.crsMotivoExtra r WITH (NOLOCK) ON r.IdMotivoExtra = x.IdMotivo
          LEFT JOIN dbo.crsTipoAprobacion ta WITH (NOLOCK) ON ta.IdTipoAprobacion = x.IdTipoAprobacion
          OUTER APPLY (SELECT TOP 1 mm.Reloj FROM dbo.crsMarcacion mm WITH (NOLOCK) WHERE mm.IdJornada = x.IdJornada ORDER BY mm.Fecha) k
          WHERE x.FechaIni >= ${ymd(from)} AND x.FechaIni < DATEADD(day, 1, CAST(${ymd(to)} AS datetime))
            ${st} ${employeeFilter(args as { identification?: string; name?: string })} ${clock}
          ORDER BY e.NombreCompleto, x.FechaIni`);
        const mapped = rows.map((r) => ({ ...r, hours: Math.round((Number(r.minutes ?? 0) / 60) * 100) / 100, clockName: clockName(r.clock) }));
        return {
          rows: mapped.length,
          result: {
            company: ATTENDANCE_COMPANY_NAME,
            from,
            to,
            status,
            count: mapped.length,
            totalHours: Math.round(mapped.reduce((s, r) => s + r.hours, 0) * 100) / 100,
            truncated: mapped.length === 3000,
            overtime: mapped,
          },
        };
      }),
    );
  }
}
