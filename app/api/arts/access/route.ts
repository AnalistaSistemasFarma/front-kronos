import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { prisma } from '../../../../lib/prisma';
import { getArtsTraceabilityCompanyIds } from '../../../../lib/arts/access';

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    const userId = session?.user?.id != null ? String(session.user.id) : '';
    const email = session?.user?.email ?? '';
    if (!userId || !email) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    // Same rule as the data routes: subprocess /process/arts/trazability, per company.
    // The former match by subprocess name ("Seguimiento") was dropped: a name is not
    // unique across modules, so only the URL identifies the permission.
    const companies = await getArtsTraceabilityCompanyIds(email);

    const departmentRows = await prisma.departmentUser.findMany({
      where: {
        id_user: userId,
      },
      select: { id_department: true, department: { select: { department: true } } },
    });
    const departments = departmentRows.map((g) => ({
      id_department: g.id_department,
      department: g.department.department,
    }));

    return NextResponse.json({ canViewTeam: companies.length > 0, companies, departments });
  } catch (err) {
    console.error('API ARTS ACCESS: request failed:', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
