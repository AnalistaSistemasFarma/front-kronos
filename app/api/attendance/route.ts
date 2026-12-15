import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../auth/[...nextauth]/route';
import { canUseAttendancePilot } from '../../../lib/attendance/access';
import * as copySource from '../../../lib/attendance/repository';
import { type EmployeeFilter, type OvertimeFilter } from '../../../lib/attendance/repository';
import * as liveSource from '../../../lib/attendance/cronosegRepository';
import { isCronosegSource } from '../../../lib/attendance/cronosegSource';
import { isApprovalType } from '../../../lib/attendance/overtimeApproval';

/**
 * ATTENDANCE PILOT (CronoSeg replacement). GET ?view=meta|dashboard|punches|schedule|overtime ; POST = approve overtime.
 * Source: live CronoSeg tables when ATT_SOURCE=cronoseg (read only, approvals disabled); otherwise the `att` copy,
 * which exists only in the testing database (elsewhere it answers 404 "not available").
 */
const live = () => isCronosegSource();
const source = () => (live() ? liveSource : copySource);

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
  if (!live() && !(await copySource.isPilotAvailable())) {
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
      const src = source();
      const [catalogs, reasons, periods] = await Promise.all([src.getCatalogs(), src.getOvertimeReasons(), src.getRecentPeriods()]);
      return NextResponse.json(jsonSafe({ ...catalogs, reasons, periods, readOnly: live() }));
    }
    const from = sp.get('from') ?? '';
    const to = sp.get('to') ?? '';
    if (!DATE_RE.test(from) || !DATE_RE.test(to) || from > to) {
      return NextResponse.json({ error: 'Rango de fechas inválido' }, { status: 400 });
    }
    const filter = readFilter(sp);
    if (view === 'dashboard') {
      return NextResponse.json(jsonSafe(await source().getDashboard(from, to, filter)));
    }
    if (view === 'punches') {
      const rows = await source().getPunchReport(from, to, filter, sp.get('clock') || undefined);
      return NextResponse.json(jsonSafe({ rows }));
    }
    if (view === 'schedule') {
      return NextResponse.json(jsonSafe(await source().getScheduleMatrix(from, to, filter)));
    }
    if (view === 'overtime') {
      const status = (sp.get('status') as OvertimeFilter['status']) || 'pending';
      const rows = await source().getOvertimeList(from, to, { ...filter, status });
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
    if (live()) return NextResponse.json({ error: 'Solo lectura: las extras se deciden en CronoSeg' }, { status: 409 });
    const body = (await req.json().catch(() => null)) as {
      ids?: unknown; newType?: unknown; reasonId?: unknown; note?: unknown;
    } | null;
    const ids = Array.isArray(body?.ids) ? body!.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
    if (!ids.length) return NextResponse.json({ error: 'Seleccione al menos una extra' }, { status: 400 });
    if (!isApprovalType(body?.newType)) return NextResponse.json({ error: 'Tipo de aprobación inválido' }, { status: 400 });
    const reasonId = typeof body?.reasonId === 'number' && body.reasonId > 0 ? body.reasonId : null;
    const note = typeof body?.note === 'string' ? body.note.slice(0, 255) : '';
    try {
      const result = await copySource.approveOvertime({ ids, newType: body!.newType as 0 | 1 | 2 | 3, reasonId, note, user: g.email! });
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
