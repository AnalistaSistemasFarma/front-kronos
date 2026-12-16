import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { getRoomsLevel } from '../../../../lib/rooms/access';
import { loadCatalog } from '../../../../lib/rooms/catalog';
import { READ_ONLY_MESSAGE, graphCredentials, isReadOnly, toPublicRooms } from '../../../../lib/rooms/config';
import { todayBogota } from '../../../../lib/rooms/dates';
import { canManageRooms } from '../../../../lib/rooms/managers';
import { errorResponse } from '../../../../lib/rooms/response';

export const dynamic = 'force-dynamic';

/**
 * Module configuration for the browser: user level, whether the user can
 * manage rooms, sites and rooms (never the mailbox), read-only mode and
 * today's date in Bogotá. Exposes no secrets.
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const level = await getRoomsLevel(session.user.email);
    if (!level) return NextResponse.json({ level: null }, { headers: { 'Cache-Control': 'no-store' } });

    const catalog = await loadCatalog();
    return NextResponse.json(
      {
        level,
        canManageRooms: canManageRooms(session.user.email),
        catalogReady: catalog.persistent,
        configured: Boolean(graphCredentials()),
        readOnly: isReadOnly(),
        readOnlyMessage: READ_ONLY_MESSAGE,
        today: todayBogota(),
        sites: catalog.sites,
        rooms: toPublicRooms(catalog.rooms),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return errorResponse(err, 'config');
  }
}
