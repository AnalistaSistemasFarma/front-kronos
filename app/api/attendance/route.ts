import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../auth/[...nextauth]/route';
import { canUseAttendancePilot } from '../../../lib/attendance/access';
import {
  approveOvertime,
  getCatalogs,
  getDashboard,
  getRecentPeriods,
  getOvertimeList,
  getOvertimeReasons,
  getPunchReport,
  getScheduleMatrix,
  isPilotAvailable,
  type EmployeeFilter,
  type OvertimeFilter,
} from '../../../lib/attendance/repository';
import { isApprovalType } from '../../../lib/attendance/overtimeApproval';

/**
 * ATTENDANCE PILOT (CronoSeg replacement). GET ?view=meta|punches|schedule|overtime ; POST = approve overtime.
 * Works only where the `att` schema exists (testing database); elsewhere it answers 404 "not available".
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const num = (v: string | null) => (v && /^\d+$/.test(v) ? Number(v) : undefined);

function readFilter(sp: URLSearchParams): EmployeeFilter {
  return {
    companyId: num(sp.get('companyId')),
    dependencyId: num(sp.get('dependencyId')),
    departmentId: num(sp.get('departmentId')),
    areaId: num(sp.get('areaId')),
    divisionId: num(sp.get('divisionId')),
    costCenterId: num(sp.get('costCenterId')),
    cityId: num(sp.get('cityId')),
    groupId: num(sp.get('groupId')),
    positionId: num(sp.get('positionId')),
    text: sp.get('text')?.slice(0, 100) || undefined,
    onlyActive: sp.get('onlyActive') === '1' ? true : undefined,
  };
}

function jsonSafe(data: unknown) {
  return JSON.parse(JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)));
}

async function guard() {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  if (!(await canUseAttendancePilot(email))) return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  if (!(await isPilotAvailable())) {
    return { error: NextResponse.json({ error: 'El piloto de asistencia no está disponible en este ambiente.' }, { status: 404 }) };
  }
  return { email };
}

export async function GET(req: NextRequest) {
  try {
    const g = await guard();
    if (g.error) return g.error;
    const sp = req.nextUrl.searchParams;
    const view = sp.get('view') ?? 'meta';
    if (view === 'meta') {
      const [catalogs, reasons, periods] = await Promise.all([getCatalogs(), getOvertimeReasons(), getRecentPeriods()]);
      return NextResponse.json(jsonSafe({ ...catalogs, reasons, periods }));
    }
    const from = sp.get('from') ?? '';
    const to = sp.get('to') ?? '';
    if (!DATE_RE.test(from) || !DATE_RE.test(to) || from > to) {
      return NextResponse.json({ error: 'Rango de fechas inválido' }, { status: 400 });
    }
    const filter = readFilter(sp);
    if (view === 'dashboard') {
      return NextResponse.json(jsonSafe(await getDashboard(from, to, filter)));
    }
    if (view === 'punches') {
      const rows = await getPunchReport(from, to, filter, sp.get('clock') || undefined);
      return NextResponse.json(jsonSafe({ rows }));
    }
    if (view === 'schedule') {
      return NextResponse.json(jsonSafe(await getScheduleMatrix(from, to, filter)));
    }
    if (view === 'overtime') {
      const status = (sp.get('status') as OvertimeFilter['status']) || 'pending';
      const rows = await getOvertimeList(from, to, { ...filter, status });
      return NextResponse.json(jsonSafe({ rows }));
    }
    return NextResponse.json({ error: 'Vista desconocida' }, { status: 400 });
  } catch (error) {
    console.error('attendance GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const g = await guard();
    if (g.error) return g.error;
    const body = (await req.json().catch(() => null)) as {
      ids?: unknown; newType?: unknown; reasonId?: unknown; note?: unknown;
    } | null;
    const ids = Array.isArray(body?.ids) ? body!.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
    if (!ids.length) return NextResponse.json({ error: 'Seleccione al menos una extra' }, { status: 400 });
    if (!isApprovalType(body?.newType)) return NextResponse.json({ error: 'Tipo de aprobación inválido' }, { status: 400 });
    const reasonId = typeof body?.reasonId === 'number' && body.reasonId > 0 ? body.reasonId : null;
    const note = typeof body?.note === 'string' ? body.note.slice(0, 255) : '';
    try {
      const result = await approveOvertime({ ids, newType: body!.newType as 0 | 1 | 2 | 3, reasonId, note, user: g.email! });
      return NextResponse.json(result);
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (msg.startsWith('El motivo')) return NextResponse.json({ error: msg }, { status: 400 });
      throw e;
    }
  } catch (error) {
    console.error('attendance POST error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
