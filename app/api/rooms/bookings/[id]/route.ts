import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../../auth/[...nextauth]/route';
import { getRoomsLevel } from '../../../../../lib/rooms/access';
import { errorResponse } from '../../../../../lib/rooms/response';
import type { BookingRequest } from '../../../../../lib/rooms/rules';
import { cancelBooking, updateBooking } from '../../../../../lib/rooms/service';

export const dynamic = 'force-dynamic';

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

/**
 * PATCH /api/rooms/bookings/{iCalUId}?room=<current room>&date=<current date>
 * Body: { roomId, date, startTime, endTime, subject, attendees } — new values.
 * Only the organizer (with booking permission) can edit; 409 on conflicts.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { id } = await params;
    const q = new URL(req.url).searchParams;
    const level = await getRoomsLevel(session.user.email);
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'Solicitud no válida.' }, { status: 400 });
    }
    const request: BookingRequest = {
      roomId: str(body.roomId, 100),
      date: str(body.date, 10),
      startTime: str(body.startTime, 5),
      endTime: str(body.endTime, 5),
      subject: str(body.subject, 300),
      attendees: str(body.attendees, 5000),
      recurrence: { type: 'none' },
    };
    const result = await updateBooking(
      session.user.email,
      level,
      { roomId: q.get('room') ?? '', iCalUId: String(id ?? '').slice(0, 1000), date: q.get('date') ?? '' },
      request
    );
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return errorResponse(err, 'update booking');
  }
}

/**
 * DELETE /api/rooms/bookings/{iCalUId}?room=&date=YYYY-MM-DD&scope=day|series
 * Only the organizer or a module administrator (403 for everyone else).
 * Body (optional JSON): { reason } — required when cancelling someone else's
 * meeting; the organizer receives it by email.
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { id } = await params;
    const q = new URL(req.url).searchParams;
    const level = await getRoomsLevel(session.user.email);
    let reason = '';
    try {
      const body = (await req.json()) as { reason?: unknown };
      reason = typeof body?.reason === 'string' ? body.reason.slice(0, 1000) : '';
    } catch {
      /* no body: cancelling one's own meeting */
    }
    const result = await cancelBooking(session.user.email, level, {
      reason,
      roomId: q.get('room') ?? '',
      iCalUId: String(id ?? '').slice(0, 1000),
      date: q.get('date') ?? '',
      scope: q.get('scope') === 'series' ? 'series' : 'day',
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return errorResponse(err, 'cancel booking');
  }
}
