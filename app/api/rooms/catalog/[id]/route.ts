import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../../auth/[...nextauth]/route';
import { deleteRoom } from '../../../../../lib/rooms/catalog';
import { isRoomManager } from '../../../../../lib/rooms/managers';
import { errorResponse } from '../../../../../lib/rooms/response';

export const dynamic = 'force-dynamic';

/**
 * DELETE /api/rooms/catalog/{roomId} — removes a room from the module (soft
 * delete; the mailbox and its meetings in Microsoft 365 are not touched).
 * ONLY room managers; everyone else gets 403.
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!isRoomManager(session.user.email)) {
      return NextResponse.json({ error: 'Solo los administradores del módulo pueden eliminar salas.' }, { status: 403 });
    }
    const { id } = await params;
    await deleteRoom(String(id ?? '').slice(0, 64), session.user.email.toLowerCase());
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err, 'delete room');
  }
}
