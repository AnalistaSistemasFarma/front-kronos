import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { createRoom } from '../../../../lib/rooms/catalog';
import { toPublicRooms } from '../../../../lib/rooms/config';
import { canManageRooms, validateNewRoom } from '../../../../lib/rooms/managers';
import { errorResponse } from '../../../../lib/rooms/response';
import { verifyRoomMailbox } from '../../../../lib/rooms/service';

export const dynamic = 'force-dynamic';

/**
 * POST /api/rooms/catalog — creates a room (and its site if new).
 * ONLY room managers (lib/rooms/managers.ts); everyone else gets 403.
 * The mailbox must already exist in Microsoft 365 (checked with Graph).
 */
export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!canManageRooms(session.user.email)) {
      return NextResponse.json({ error: 'Solo los administradores del módulo pueden crear salas.' }, { status: 403 });
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'Solicitud no válida.' }, { status: 400 });
    }
    const input = validateNewRoom(body);
    if (typeof input === 'string') return NextResponse.json({ error: input }, { status: 400 });

    await verifyRoomMailbox(input.mailbox);
    const room = await createRoom(input, session.user.email.toLowerCase());
    return NextResponse.json({ ok: true, room: toPublicRooms([room])[0] }, { status: 201 });
  } catch (err) {
    return errorResponse(err, 'create room');
  }
}
