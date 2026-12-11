import 'server-only';
import { prisma } from '../prisma';
import { DEFAULT_SITE_NAME, environmentRooms, type Room, type Site } from './config';
import type { NewRoomInput } from './managers';
import { BookingError } from './rules';

/**
 * Room catalog (sites and rooms), stored in KRONOSDB tables created by
 * scripts/rooms/02-rooms-catalog.sql (raw SQL, no Prisma model):
 *
 *   dbo.room_site  sites (sedes)
 *   dbo.room       rooms; soft delete with is_active = 0
 *
 * Bootstrap: while dbo.room has NO rows at all, the rooms in SALAS_ROOMS are
 * imported once under «Sede principal». If the tables do not exist yet (script
 * not run), the module keeps working read-only from SALAS_ROOMS and the
 * create/delete buttons answer with a clear message.
 */

interface RoomRow {
  roomKey: string;
  mailbox: string;
  name: string;
  windowDays: number;
  siteId: number;
  siteName: string;
}

export interface Catalog {
  rooms: Room[];
  sites: Site[];
  /** false when the catalog tables do not exist (SALAS_ROOMS fallback). */
  persistent: boolean;
}

function toRoom(r: RoomRow): Room {
  return {
    id: r.roomKey,
    mailbox: r.mailbox,
    name: r.name,
    windowDays: Number(r.windowDays),
    siteId: Number(r.siteId),
    siteName: r.siteName,
  };
}

async function readActiveRooms(): Promise<Room[]> {
  const rows = await prisma.$queryRaw<RoomRow[]>`
    SELECT r.room_key AS roomKey, r.mailbox AS mailbox, r.name AS name,
           r.window_days AS windowDays, s.id_room_site AS siteId, s.name AS siteName
    FROM dbo.room r
    JOIN dbo.room_site s ON s.id_room_site = r.id_room_site
    WHERE r.is_active = 1
    ORDER BY s.name, r.name
  `;
  return rows.map(toRoom);
}

async function ensureSite(name: string, by: string): Promise<number> {
  const found = await prisma.$queryRaw<Array<{ id: number }>>`
    SELECT TOP 1 id_room_site AS id FROM dbo.room_site WHERE name = ${name}
  `;
  if (found[0]) return Number(found[0].id);
  const created = await prisma.$queryRaw<Array<{ id: number }>>`
    INSERT INTO dbo.room_site (name, created_by) OUTPUT INSERTED.id_room_site AS id VALUES (${name}, ${by})
  `;
  return Number(created[0].id);
}

/** Imports SALAS_ROOMS once, only if dbo.room is completely empty. */
async function bootstrapFromEnvironment(): Promise<void> {
  const count = await prisma.$queryRaw<Array<{ n: number }>>`SELECT COUNT(*) AS n FROM dbo.room`;
  if (Number(count[0]?.n ?? 0) > 0) return;
  const envRooms = environmentRooms();
  if (envRooms.length === 0) return;
  const siteId = await ensureSite(DEFAULT_SITE_NAME, 'system');
  for (const r of envRooms) {
    try {
      await prisma.$executeRaw`
        INSERT INTO dbo.room (id_room_site, room_key, mailbox, name, window_days, is_active, created_by)
        VALUES (${siteId}, ${r.id}, ${r.mailbox}, ${r.name}, ${r.windowDays}, 1, ${'system'})
      `;
    } catch {
      /* another request imported it first (unique index): ignore */
    }
  }
}

/** Active rooms and their sites. Falls back to SALAS_ROOMS if the tables are missing. */
export async function loadCatalog(): Promise<Catalog> {
  try {
    await bootstrapFromEnvironment();
    const rooms = await readActiveRooms();
    const sites = new Map<number, Site>();
    for (const r of rooms) sites.set(r.siteId, { id: r.siteId, name: r.siteName });
    return { rooms, sites: [...sites.values()], persistent: true };
  } catch (err) {
    console.error('[rooms] catalog tables not available, using SALAS_ROOMS:', err instanceof Error ? err.message : err);
    const rooms = environmentRooms();
    return {
      rooms,
      sites: rooms.length ? [{ id: 0, name: DEFAULT_SITE_NAME }] : [],
      persistent: false,
    };
  }
}

const NOT_READY = 'El catálogo de salas aún no está creado en la base de datos (falta el script 02-rooms-catalog.sql).';

/**
 * Creates (or reactivates) a room. The mailbox must already exist in Microsoft
 * 365 as a room resource: the caller verifies it with Graph before calling.
 */
export async function createRoom(input: NewRoomInput, by: string): Promise<Room> {
  const catalog = await loadCatalog();
  if (!catalog.persistent) throw new BookingError(NOT_READY, 503);
  const roomKey = input.mailbox.split('@')[0];
  const clash = catalog.rooms.find((r) => r.id === roomKey && r.mailbox !== input.mailbox);
  if (clash) throw new BookingError(`Ya existe otra sala con el identificador «${roomKey}».`, 409);
  if (catalog.rooms.some((r) => r.mailbox === input.mailbox)) {
    throw new BookingError('Esa sala ya está creada en el módulo.', 409);
  }
  const siteId = await ensureSite(input.siteName, by);
  const existing = await prisma.$queryRaw<Array<{ id: number }>>`
    SELECT TOP 1 id_room AS id FROM dbo.room WHERE mailbox = ${input.mailbox}
  `;
  if (existing[0]) {
    await prisma.$executeRaw`
      UPDATE dbo.room
      SET id_room_site = ${siteId}, room_key = ${roomKey}, name = ${input.name}, window_days = ${input.windowDays},
          is_active = 1, deleted_at = NULL, deleted_by = NULL
      WHERE id_room = ${Number(existing[0].id)}
    `;
  } else {
    await prisma.$executeRaw`
      INSERT INTO dbo.room (id_room_site, room_key, mailbox, name, window_days, is_active, created_by)
      VALUES (${siteId}, ${roomKey}, ${input.mailbox}, ${input.name}, ${input.windowDays}, 1, ${by})
    `;
  }
  return { id: roomKey, mailbox: input.mailbox, name: input.name, windowDays: input.windowDays, siteId, siteName: input.siteName };
}

/**
 * Deletes a room from the module (soft delete). It does not touch the mailbox
 * nor the meetings in Microsoft 365: they just stop showing here.
 */
export async function deleteRoom(roomKey: string, by: string): Promise<void> {
  const catalog = await loadCatalog();
  if (!catalog.persistent) throw new BookingError(NOT_READY, 503);
  const key = String(roomKey ?? '').trim().toLowerCase();
  if (!catalog.rooms.some((r) => r.id === key)) throw new BookingError('La sala no existe.', 404);
  await prisma.$executeRaw`
    UPDATE dbo.room SET is_active = 0, deleted_at = SYSUTCDATETIME(), deleted_by = ${by}
    WHERE room_key = ${key} AND is_active = 1
  `;
}
