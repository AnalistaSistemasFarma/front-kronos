/**
 * Room managers: the ONLY people who can create and delete rooms (and sites)
 * in the Rooms module. Pure module (also used on the client to show buttons;
 * the server re-checks every request).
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

export function isRoomManager(email: string | null | undefined): boolean {
  const e = String(email ?? '').trim().toLowerCase();
  return e !== '' && ROOM_MANAGERS.includes(e);
}

export interface NewRoomInput {
  siteName: string;
  name: string;
  mailbox: string;
  windowDays: number;
}

export const MAX_ROOM_NAME = 120;
export const MAX_SITE_NAME = 120;

/** Validates and normalizes a new room. Returns an error message (Spanish, for the UI) or the clean input. */
export function validateNewRoom(raw: Partial<Record<keyof NewRoomInput, unknown>>): NewRoomInput | string {
  const siteName = String(raw.siteName ?? '').trim().replace(/\s+/g, ' ');
  const name = String(raw.name ?? '').trim().replace(/\s+/g, ' ');
  const mailbox = String(raw.mailbox ?? '').trim().toLowerCase();
  const windowDays = Number(raw.windowDays ?? 15);
  if (!siteName) return 'Escriba o elija la sede.';
  if (siteName.length > MAX_SITE_NAME) return `El nombre de la sede admite máximo ${MAX_SITE_NAME} caracteres.`;
  if (!name) return 'Escriba el nombre de la sala.';
  if (name.length > MAX_ROOM_NAME) return `El nombre de la sala admite máximo ${MAX_ROOM_NAME} caracteres.`;
  if (!MAILBOX_RE.test(mailbox)) return 'El correo del buzón de la sala no es válido.';
  if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 1080) {
    return 'La ventana de reserva debe ser un número de días entre 1 y 1080.';
  }
  return { siteName, name, mailbox, windowDays };
}
