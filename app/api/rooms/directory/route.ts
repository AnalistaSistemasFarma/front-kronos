import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { prisma } from '../../../../lib/prisma';
import { getRoomsLevel } from '../../../../lib/rooms/access';
import { canBook } from '../../../../lib/rooms/permissions';

export const dynamic = 'force-dynamic';

const MAX_RESULTS = 20;

/**
 * GET /api/rooms/directory?q=<text> — invitee suggestions for the booking form:
 * active internal SynerLink users (name and email only; suppliers excluded).
 * Only for users who can book rooms.
 */
export async function GET(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const level = await getRoomsLevel(session.user.email);
    if (!canBook(level)) {
      return NextResponse.json({ error: 'No tiene permiso para reservar salas.' }, { status: 403 });
    }

    const q = (new URL(req.url).searchParams.get('q') ?? '').trim().slice(0, 80);
    const users = await prisma.user.findMany({
      where: {
        isActive: true,
        role: { not: 'supplier' },
        ...(q
          ? { OR: [{ email: { contains: q } }, { name: { contains: q } }] }
          : {}),
      },
      select: { name: true, email: true },
      orderBy: { name: 'asc' },
      take: MAX_RESULTS,
    });
    return NextResponse.json(
      { people: users.map((u) => ({ name: u.name ?? u.email, email: u.email.toLowerCase() })) },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[rooms] directory:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'No se pudo consultar el directorio.' }, { status: 500 });
  }
}
