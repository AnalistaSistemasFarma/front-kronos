import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../../../auth/[...nextauth]/route';
import { canViewHelpdeskDashboard } from '../../../../../../lib/help-desk/dashboard/access';
import { toCaseFullDetail } from '../../../../../../lib/help-desk/dashboard/aggregate';
import { loadHelpdeskCaseById } from '../../../../../../lib/help-desk/dashboard/db';

export const dynamic = 'force-dynamic';

/**
 * GET /api/help-desk/dashboard/cases/{id}
 * Dashboard Helpdesk: full detail of ONE case (description and resolution included).
 * Requires the /process/help-desk/dashboard subprocess.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });

    if (!(await canViewHelpdeskDashboard(email))) {
      return NextResponse.json({ error: 'No tiene acceso al Dashboard Helpdesk.' }, { status: 403 });
    }

    const { id: raw } = await params;
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'El número de caso no es válido.' }, { status: 400 });
    }

    const row = await loadHelpdeskCaseById(id);
    if (!row) return NextResponse.json({ error: 'No se encontró el caso.' }, { status: 404 });

    return NextResponse.json(toCaseFullDetail(row), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('Error /api/help-desk/dashboard/cases/[id]:', err);
    return NextResponse.json({ error: 'No se pudo cargar el detalle del caso.' }, { status: 500 });
  }
}
