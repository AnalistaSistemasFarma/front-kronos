import 'server-only';
import { loadCatalog } from './catalog';
import { READ_ONLY_MESSAGE, graphCredentials, isReadOnly, type GraphCredentials, type Room } from './config';
import { GRAPH_TIME_ZONE, bogotaMs, formatTime12h, isDate, todayBogota } from './dates';
import {
  calendarView,
  createEvent,
  deleteEvent,
  getEvent,
  updateEvent,
  isBusy,
  isPrivate,
  localTimes,
  GraphError,
  type GraphEvent,
} from './graph';
import { canBook, canCancel, type RoomsLevel } from './permissions';
import { bookingWindowFor, validateCancelReason } from './managers';
import { sendServerMessage } from '../email/sendServerMessage';
import {
  BookingError,
  TEAMS_MEETING_FIELDS,
  expandDates,
  findConflicts,
  graphPattern,
  parseAttendees,
  requireWritable,
  teamsFieldsForEdit,
  toOccurrences,
  validateNotPast,
  validateRequest,
  validateWindow,
  type BookingRequest,
  type ExistingEvent,
} from './rules';
import { brandText } from '../brand/config';

/**
 * Rooms module use cases (SERVER ONLY). The app/api/rooms routes resolve the
 * session and the level; everything else happens here.
 */

export interface RoomEvent {
  /** iCalUId: together with the date it identifies the occurrence. */
  id: string;
  startTime: string;
  endTime: string;
  subject: string;
  organizer: string | null;
  isPrivate: boolean;
  isSeries: boolean;
  /** The session user can cancel it (organizer or administrator). */
  cancellable: boolean;
  /** The session user is the organizer (cancelling someone else's needs a reason). */
  isOwn: boolean;
  /** The organizer can edit it (own meeting, booking permission, real times). */
  editable: boolean;
  /** Invitees (only for the organizer's own meetings, to prefill the edit form). */
  attendees?: string[];
}

export interface RoomOccupancy {
  id: string;
  name: string;
  siteId: number;
  siteName: string;
  events: RoomEvent[];
  error: string | null;
}

interface Context {
  cred: GraphCredentials;
  rooms: Room[];
}

/** Graph credentials and room catalog; BookingError 503 if something is missing. */
export async function getContext(): Promise<Context> {
  const cred = graphCredentials();
  const { rooms } = await loadCatalog();
  if (!cred) {
    throw new BookingError('El módulo de salas no está configurado en este ambiente.', 503);
  }
  return { cred, rooms };
}

/**
 * Checks that a mailbox exists in Microsoft 365 and its calendar can be read,
 * before registering it as a room. (Creating the room mailbox itself is done
 * in Exchange, outside SynerLink.)
 */
export async function verifyRoomMailbox(mailbox: string): Promise<void> {
  const cred = graphCredentials();
  if (!cred) throw new BookingError('El módulo de salas no está configurado en este ambiente.', 503);
  try {
    await calendarView(cred, mailbox, todayBogota());
  } catch (err) {
    if (err instanceof GraphError && err.status === 404) {
      throw new BookingError(
        'Ese buzón no existe en Microsoft 365. Primero se crea el buzón de sala en Exchange y luego se agrega aquí.',
        400
      );
    }
    throw err;
  }
}

function roomById(rooms: Room[], id: string): Room {
  const room = rooms.find((r) => r.id === String(id ?? '').trim().toLowerCase());
  if (!room) throw new BookingError('La sala no existe.', 404);
  return room;
}

function isSeriesEvent(e: GraphEvent): boolean {
  const t = (e.type ?? '').toLowerCase();
  return t === 'occurrence' || t === 'exception' || t === 'seriesmaster' || Boolean(e.seriesMasterId);
}

function organizerEmail(e: GraphEvent): string {
  return (e.organizer?.emailAddress?.address ?? '').trim().toLowerCase();
}

/** Event as shown for the day: clipped if it starts before or ends after it. */
/** Invitees of a meeting: everyone except resources (rooms) and the organizer. */
function inviteeEmails(e: GraphEvent): string[] {
  const organizer = organizerEmail(e);
  return (e.attendees ?? [])
    .filter((a) => (a.type ?? '').toLowerCase() !== 'resource')
    .map((a) => (a.emailAddress?.address ?? '').trim().toLowerCase())
    .filter((a) => a !== '' && a !== organizer);
}

function toRoomEvent(e: GraphEvent, day: string, sessionEmail: string, level: RoomsLevel | null): RoomEvent {
  const t = localTimes(e);
  const own = organizerEmail(e) !== '' && organizerEmail(e) === sessionEmail.trim().toLowerCase();
  // The organizer always sees the real subject of their own meetings, even private ones.
  const priv = isPrivate(e) && !own;
  const sameDay = t.date === day && t.endDate === day;
  return {
    id: e.iCalUId ?? e.id,
    startTime: t.date < day ? '00:00' : t.startTime,
    endTime: t.endDate > day ? '24:00' : t.endTime,
    subject: priv ? 'Ocupado' : (e.subject ?? '').trim() || '(sin asunto)',
    editable: own && sameDay && Boolean(e.iCalUId) && canBook(level),
    ...(own ? { attendees: inviteeEmails(e) } : {}),
    organizer: priv ? null : e.organizer?.emailAddress?.name?.trim() || null,
    isPrivate: priv,
    isSeries: isSeriesEvent(e),
    cancellable: Boolean(e.iCalUId) && canCancel(level, sessionEmail, organizerEmail(e)),
    isOwn: own,
  };
}

/** Occupancy of every room for a day. If one room fails, the others are still shown. */
export async function getDayOccupancy(
  date: string,
  sessionEmail: string,
  level: RoomsLevel | null,
  siteId: number | null = null
): Promise<RoomOccupancy[]> {
  if (!isDate(date)) throw new BookingError('La fecha no es válida.');
  const { cred, rooms } = await getContext();
  const visible = siteId === null ? rooms : rooms.filter((r) => r.siteId === siteId);
  return Promise.all(
    visible.map(async (room) => {
      const site = { siteId: room.siteId, siteName: room.siteName };
      try {
        const events = (await calendarView(cred, room.mailbox, date))
          .filter(isBusy)
          .map((e) => toRoomEvent(e, date, sessionEmail, level))
          .sort((a, b) => a.startTime.localeCompare(b.startTime) || a.endTime.localeCompare(b.endTime));
        return { id: room.id, name: room.name, ...site, events, error: null };
      } catch (err) {
        console.error(`[rooms] occupancy of ${room.id}:`, err instanceof Error ? err.message : err);
        return { id: room.id, name: room.name, ...site, events: [], error: 'No se pudo leer el calendario de esta sala.' };
      }
    })
  );
}

function toExisting(e: GraphEvent): ExistingEvent {
  const t = localTimes(e);
  return {
    startMs: bogotaMs(t.date, t.startTime),
    endMs: bogotaMs(t.endDate, t.endTime),
    subject: isPrivate(e) ? 'Ocupado' : (e.subject ?? '').trim() || '(sin asunto)',
    date: t.date,
    startTime: t.startTime,
    endTime: t.endTime,
  };
}

function eventBody(
  r: BookingRequest,
  room: Room,
  attendees: string[],
  date: string,
  pattern: Record<string, unknown> | null,
  until: string | null
): Record<string, unknown> {
  return {
    subject: r.subject.trim(),
    start: { dateTime: `${date}T${r.startTime}:00`, timeZone: GRAPH_TIME_ZONE },
    end: { dateTime: `${date}T${r.endTime}:00`, timeZone: GRAPH_TIME_ZONE },
    location: { displayName: room.name, locationEmailAddress: room.mailbox, locationType: 'conferenceRoom' },
    attendees: [
      { type: 'resource', emailAddress: { address: room.mailbox, name: room.name } },
      ...attendees
        .filter((a) => a !== room.mailbox)
        .map((a) => ({ type: 'required', emailAddress: { address: a } })),
    ],
    ...(pattern && until
      ? {
          recurrence: {
            pattern,
            range: { type: 'endDate', startDate: date, endDate: until, recurrenceTimeZone: GRAPH_TIME_ZONE },
          },
        }
      : {}),
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Room's response (accepted/declined/none…) to an organizer's event. */
async function roomResponse(cred: GraphCredentials, organizer: string, id: string, mailbox: string) {
  const ev = await getEvent(cred, organizer, id);
  const room = (ev.attendees ?? []).find((a) => (a.emailAddress?.address ?? '').toLowerCase() === mailbox);
  return (room?.status?.response ?? 'none').toLowerCase();
}

/** Does the event have its Teams join link? null when it could not be checked. */
async function hasTeamsLink(cred: GraphCredentials, organizer: string, id: string): Promise<boolean | null> {
  try {
    const linked = Boolean((await getEvent(cred, organizer, id)).onlineMeeting?.joinUrl);
    if (!linked) console.warn('[rooms] booking created without a Teams link');
    return linked;
  } catch (err) {
    console.error('[rooms] could not check the Teams link:', err instanceof Error ? err.message : err);
    return null;
  }
}

export interface BookingResult {
  created: number;
  pendingConfirmation: boolean;
  /** false: Microsoft 365 did not generate the Teams link; null: not checked. */
  teamsLink: boolean | null;
}

/**
 * Creates a single or recurring booking in the SESSION USER's calendar (never
 * an organizer sent by the client), with the room as a resource attendee.
 * Everything is validated before writing: fields, 1-year cap, booking window,
 * conflicts across the whole series and read-only mode.
 */
export async function createBooking(
  sessionEmail: string,
  level: RoomsLevel | null,
  r: BookingRequest,
  now: Date = new Date()
): Promise<BookingResult> {
  if (!canBook(level)) throw new BookingError('No tiene permiso para reservar salas.', 403);
  validateRequest(r);
  const { cred, rooms } = await getContext();
  const room = roomById(rooms, r.roomId);
  const attendees = parseAttendees(r.attendees);
  const dates = expandDates(r.date, r.recurrence ?? { type: 'none' });
  const occ = toOccurrences(dates, r.startTime, r.endTime);
  validateNotPast(occ, now.getTime());
  validateWindow(dates, todayBogota(now), bookingWindowFor(sessionEmail, room.windowDays), room.name);

  const existing = (await calendarView(cred, room.mailbox, dates[0], dates[dates.length - 1]))
    .filter(isBusy)
    .map(toExisting);
  const conflicts = findConflicts(occ, existing);
  if (conflicts.length > 0) {
    throw new BookingError(
      dates.length > 1
        ? `La sala ya está ocupada en ${new Set(conflicts.map((c) => c.date)).size} de las fechas de la serie. No se creó nada.`
        : 'La sala ya está ocupada en ese horario.',
      409,
      { code: 'CONFLICT', conflicts: conflicts.slice(0, 100) }
    );
  }

  requireWritable(isReadOnly(), READ_ONLY_MESSAGE);

  const organizer = sessionEmail.trim().toLowerCase();
  const type = r.recurrence?.type ?? 'none';
  const pattern = type === 'none' || type === 'specific' ? null : graphPattern(r.date, r.recurrence);
  const bodies = pattern
    ? [{ ...eventBody(r, room, attendees, r.date, pattern, r.recurrence.until ?? null), ...TEAMS_MEETING_FIELDS }]
    : dates.map((d) => ({ ...eventBody(r, room, attendees, d, null, null), ...TEAMS_MEETING_FIELDS }));

  const createdIds: string[] = [];
  const rollback = async () => {
    for (const id of createdIds) {
      try {
        await deleteEvent(cred, organizer, id);
      } catch (err) {
        console.error('[rooms] could not roll back an event:', err instanceof Error ? err.message : err);
      }
    }
  };

  try {
    for (const body of bodies) {
      const ev = await createEvent(cred, organizer, body);
      createdIds.push(ev.id);
    }
  } catch (err) {
    await rollback();
    throw err;
  }

  // The room answers within seconds (auto-accept). If it declines, everything is rolled back.
  let pending = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    await wait(2000);
    const responses = await Promise.all(
      createdIds.slice(0, 5).map((id) => roomResponse(cred, organizer, id, room.mailbox).catch(() => 'none'))
    );
    if (responses.some((s) => s === 'declined')) {
      await rollback();
      throw new BookingError(
        `${room.name} rechazó la reserva (puede ser por la ventana de reserva o un cruce). Se deshizo todo; no quedó nada creado.`,
        409,
        { code: 'DECLINED' }
      );
    }
    pending = responses.some((s) => s !== 'accepted');
    if (!pending) break;
  }
  const teamsLink = await hasTeamsLink(cred, organizer, createdIds[0]);
  return { created: createdIds.length, pendingConfirmation: pending, teamsLink };
}

/**
 * Cancels «this day only» or «the whole series». The occurrence is identified
 * by iCalUId + date and looked up in the ORGANIZER's calendarView
 * (GET /events?$filter=iCalUId does not return series occurrences).
 */
export interface CancelResult {
  /** The organizer was notified by email (only when someone else cancelled). */
  organizerNotified: boolean;
}

/** Email to the organizer with the reason, sent through the SAPSEND mail service. */
async function notifyOrganizer(args: {
  organizer: string;
  cancelledBy: string;
  reason: string;
  roomName: string;
  date: string;
  event: GraphEvent;
  scope: 'day' | 'series';
}): Promise<boolean> {
  const t = localTimes(args.event);
  try {
    await sendServerMessage({
      userEmail: args.organizer,
      title: 'Su reserva de sala fue cancelada',
      table: [
        // Column headers of the email table: user-facing text, so quoted.
        {
          'Sala': args.roomName,
          'Fecha': args.date,
          'Hora': `${formatTime12h(t.startTime)} – ${formatTime12h(t.endTime)}`,
          'Asunto': (args.event.subject ?? '').trim() || '(sin asunto)',
          'Alcance': args.scope === 'series' ? 'Toda la serie' : 'Solo este día',
          'Cancelada por': args.cancelledBy,
          'Motivo': args.reason,
        },
      ],
      outro: brandText('Si necesita la sala, puede hacer una nueva reserva en SynerLink, en Procesos → Salas.'),
    });
    return true;
  } catch (err) {
    console.error('[rooms] could not email the organizer:', err instanceof Error ? err.message : err);
    return false;
  }
}

export async function cancelBooking(
  sessionEmail: string,
  level: RoomsLevel | null,
  params: { roomId: string; iCalUId: string; date: string; scope: 'day' | 'series'; reason?: string }
): Promise<CancelResult> {
  if (!level) throw new BookingError('No tiene acceso al módulo de salas.', 403);
  if (!isDate(params.date)) throw new BookingError('La fecha no es válida.');
  if (!params.iCalUId) throw new BookingError('Falta la reunión.');
  const { cred, rooms } = await getContext();
  const room = roomById(rooms, params.roomId);

  const inRoom = (await calendarView(cred, room.mailbox, params.date)).find((e) => e.iCalUId === params.iCalUId);
  if (!inRoom) throw new BookingError('No se encontró la reunión en la sala para esa fecha.', 404);
  const organizer = organizerEmail(inRoom);
  if (!organizer || !canCancel(level, sessionEmail, organizer)) {
    throw new BookingError('Solo el organizador o un administrador del módulo puede cancelar esta reunión.', 403);
  }

  // Cancelling someone else's meeting requires a reason, which is emailed to the organizer.
  const session = sessionEmail.trim().toLowerCase();
  const othersMeeting = session !== organizer;
  let reason = '';
  if (othersMeeting) {
    const checked = validateCancelReason(params.reason);
    if (typeof checked === 'string') throw new BookingError(checked, 400, { code: 'REASON_REQUIRED' });
    reason = checked.reason;
  }

  requireWritable(isReadOnly(), READ_ONLY_MESSAGE);

  const own = (await calendarView(cred, organizer, params.date)).find((e) => e.iCalUId === params.iCalUId);
  if (!own) throw new BookingError('No se encontró la reunión en el calendario del organizador.', 404);
  const id = params.scope === 'series' && own.seriesMasterId ? own.seriesMasterId : own.id;
  await deleteEvent(cred, organizer, id);

  if (!othersMeeting) return { organizerNotified: false };
  const organizerNotified = await notifyOrganizer({
    organizer,
    cancelledBy: session,
    reason,
    roomName: room.name,
    date: params.date,
    event: own,
    scope: params.scope,
  });
  return { organizerNotified };
}

export interface UpdateResult {
  pendingConfirmation: boolean;
}

/**
 * Edits ONE meeting (a single booking, or one day of a series) of the session
 * user: room, date, times, subject and invitees. Only the organizer can edit,
 * with booking permission. Same checks as a new booking (window, past,
 * conflicts excluding the meeting itself, read-only mode). If the new room
 * declines, the original meeting is restored.
 */
export async function updateBooking(
  sessionEmail: string,
  level: RoomsLevel | null,
  target: { roomId: string; iCalUId: string; date: string },
  r: BookingRequest,
  now: Date = new Date()
): Promise<UpdateResult> {
  if (!canBook(level)) throw new BookingError('No tiene permiso para modificar reservas.', 403);
  if (!isDate(target.date) || !target.iCalUId) throw new BookingError('Falta la reunión.');
  validateRequest({ ...r, recurrence: { type: 'none' } });
  const { cred, rooms } = await getContext();
  const currentRoom = roomById(rooms, target.roomId);
  const newRoom = roomById(rooms, r.roomId);
  const attendees = parseAttendees(r.attendees);

  const organizer = sessionEmail.trim().toLowerCase();
  const own = (await calendarView(cred, organizer, target.date)).find((e) => e.iCalUId === target.iCalUId);
  if (!own || organizerEmail(own) !== organizer) {
    throw new BookingError('Solo quien reservó la sala puede modificar esta reunión.', 403);
  }

  const occ = toOccurrences([r.date], r.startTime, r.endTime);
  validateNotPast(occ, now.getTime());
  validateWindow([r.date], todayBogota(now), bookingWindowFor(sessionEmail, newRoom.windowDays), newRoom.name);

  const existing = (await calendarView(cred, newRoom.mailbox, r.date))
    .filter(isBusy)
    .filter((e) => e.iCalUId !== target.iCalUId)
    .map(toExisting);
  const conflicts = findConflicts(occ, existing);
  if (conflicts.length > 0) {
    throw new BookingError('La sala ya está ocupada en ese horario. No se modificó la reserva.', 409, {
      code: 'CONFLICT',
      conflicts,
    });
  }

  requireWritable(isReadOnly(), READ_ONLY_MESSAGE);

  // Keep the original values to restore them if the new room declines.
  const t = localTimes(own);
  const original = eventBody(
    {
      ...r,
      subject: (own.subject ?? '').trim() || r.subject,
      startTime: t.startTime,
      endTime: t.endTime,
    },
    currentRoom,
    inviteeEmails(own),
    t.date,
    null,
    null
  );
  // No recurrence in the body: only this meeting (or this day of the series) changes.
  // The description is never sent: it holds the Teams join information.
  const changes = { ...eventBody(r, newRoom, attendees, r.date, null, null), ...teamsFieldsForEdit(own) };
  await updateEvent(cred, organizer, own.id, changes);

  let pending = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    await wait(2000);
    const response = await roomResponse(cred, organizer, own.id, newRoom.mailbox).catch(() => 'none');
    if (response === 'declined') {
      try {
        await updateEvent(cred, organizer, own.id, original);
      } catch (err) {
        console.error('[rooms] could not restore an edited event:', err instanceof Error ? err.message : err);
      }
      throw new BookingError(
        `${newRoom.name} rechazó el cambio (puede ser por la ventana de reserva o un cruce). La reserva quedó como estaba.`,
        409,
        { code: 'DECLINED' }
      );
    }
    pending = response !== 'accepted';
    if (!pending) break;
  }
  return { pendingConfirmation: pending };
}
