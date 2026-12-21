/**
 * Room managers: the ONLY people who can create and delete rooms in the Rooms
 * module. Pure module (also used on the client to show the buttons; the server
 * re-checks every request).
 *
 * Decision of Cristian Baldión, 2026-12-11 (SynerLink project «MÓDULO DE
 * SALAS»): only Nicolás Rivera and Cristian Baldión. It is a fixed list in
 * code on purpose, so nobody can grant it from Administración → Usuarios:
 * changing it requires a reviewed PR.
 */
import { MAILBOX_RE } from './config';

export const ROOM_MANAGERS: readonly string[] = [
  'nicolas.rivera@gsslatam.com',
  'cristian.baldion@gsslatam.com',
];

/**
 * People who can cancel ANY booking (Cristian Baldión, 2026-12-17). When they
 * cancel someone else's meeting they must give a reason, and the organizer
 * receives it by email. Fixed list in code on purpose, like ROOM_MANAGERS.
 */
export const BOOKING_CANCELLERS: readonly string[] = [
  'cristian.baldion@gsslatam.com',
  'nicolas.rivera@gsslatam.com',
  'brenda.sanabria@gsslatam.com',
];

export function canCancelAnyBooking(email: string | null | undefined): boolean {
  const e = String(email ?? '').trim().toLowerCase();
  return e !== '' && BOOKING_CANCELLERS.includes(e);
}

/**
 * Booking window for the people in BOOKING_CANCELLERS (Cristian Baldión,
 * 2026-12-21): they are the only ones who can book more than the room's window
 * (7 days) ahead, up to the 1-year series cap. Everyone else keeps the room's window.
 */
export const EXTENDED_WINDOW_DAYS = 365;

/** Booking window that applies to this user in a room with `roomWindowDays`. */
export function bookingWindowFor(email: string | null | undefined, roomWindowDays: number): number {
  return canCancelAnyBooking(email) ? Math.max(roomWindowDays, EXTENDED_WINDOW_DAYS) : roomWindowDays;
}

export const MIN_CANCEL_REASON = 5;
export const MAX_CANCEL_REASON = 500;

/** Normalizes the cancellation reason; returns an error message (Spanish) or the clean text. */
export function validateCancelReason(raw: unknown): { reason: string } | string {
  const reason = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (reason.length < MIN_CANCEL_REASON) return 'Escriba el motivo de la cancelación.';
  if (reason.length > MAX_CANCEL_REASON) return `El motivo admite máximo ${MAX_CANCEL_REASON} caracteres.`;
  return { reason };
}

export function canManageRooms(email: string | null | undefined): boolean {
  const e = String(email ?? '').trim().toLowerCase();
  return e !== '' && ROOM_MANAGERS.includes(e);
}

export interface NewRoomInput {
  /** Company (sede) the room belongs to: dbo.company.id_company. */
  companyId: number;
  name: string;
  mailbox: string;
  windowDays: number;
}

export const MAX_ROOM_NAME = 120;

export interface RoomUpdateInput {
  companyId: number;
  name: string;
  windowDays: number;
}

/**
 * Validates an edit of an existing room: name, company and booking window.
 * The mailbox is the room's identity in Microsoft 365 and cannot be edited
 * (to change it, delete the room and create it again).
 */
export function validateRoomUpdate(raw: Partial<Record<keyof RoomUpdateInput, unknown>>): RoomUpdateInput | string {
  const result = validateNewRoom({ ...raw, mailbox: 'placeholder@room.local' });
  if (typeof result === 'string') return result;
  return { companyId: result.companyId, name: result.name, windowDays: result.windowDays };
}

/** Validates and normalizes a new room. Returns an error message (Spanish, for the UI) or the clean input. */
export function validateNewRoom(raw: Partial<Record<keyof NewRoomInput, unknown>>): NewRoomInput | string {
  const companyId = Number(raw.companyId);
  const name = String(raw.name ?? '').trim().replace(/\s+/g, ' ');
  const mailbox = String(raw.mailbox ?? '').trim().toLowerCase();
  const windowDays = Number(raw.windowDays ?? 7);
  if (!Number.isInteger(companyId) || companyId <= 0) return 'Elija la empresa de la sala.';
  if (!name) return 'Escriba el nombre de la sala.';
  if (name.length > MAX_ROOM_NAME) return `El nombre de la sala admite máximo ${MAX_ROOM_NAME} caracteres.`;
  if (!MAILBOX_RE.test(mailbox)) return 'El correo del buzón de la sala no es válido.';
  if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 1080) {
    return 'La ventana de reserva debe ser un número de días entre 1 y 1080.';
  }
  return { companyId, name, mailbox, windowDays };
}
