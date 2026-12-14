import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../../auth/[...nextauth]/route';
import { deleteRoom, updateRoom } from '../../../../../lib/rooms/catalog';
import { toPublicRooms } from '../../../../../lib/rooms/config';
import { canManageRooms, validateRoomUpdate } from '../../../../../lib/rooms/managers';
import { errorResponse } from '../../../../../lib/rooms/response';

export const dynamic = 'force-dynamic';

// api-auth-audit: permission canManageRooms() (fixed list of room managers, lib/rooms/managers.ts) gates PATCH and DELETE

async function managerEmail(): Promise<string | NextResponse> {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canManageRooms(session.user.email)) {
    return NextResponse.json({ error: 'Solo los administradores del módulo pueden gestionar salas.' }, { status: 403 });
  }
  return session.user.email.toLowerCase();
}

/**
 * PATCH /api/rooms/catalog/{roomId} — edits name, company and booking window.
 * ONLY room managers; everyone else gets 403.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const who = await managerEmail();
    if (who instanceof NextResponse) return who;
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'Solicitud no válida.' }, { status: 400 });
    }
    const input = validateRoomUpdate(body);
    if (typeof input === 'string') return NextResponse.json({ error: input }, { status: 400 });
    const { id } = await params;
    const room = await updateRoom(String(id ?? '').slice(0, 64), input);
    return NextResponse.json({ ok: true, room: toPublicRooms([room])[0] });
  } catch (err) {
    return errorResponse(err, 'update room');
  }
}

/**
 * DELETE /api/rooms/catalog/{roomId} — removes a room from the module (soft
 * delete; the mailbox and its meetings in Microsoft 365 are not touched).
 * ONLY room managers; everyone else gets 403.
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const who = await managerEmail();
    if (who instanceof NextResponse) return who;
    const { id } = await params;
    await deleteRoom(String(id ?? '').slice(0, 64), who);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err, 'delete room');
  }
}
