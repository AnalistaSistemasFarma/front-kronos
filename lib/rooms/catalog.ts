import 'server-only';
import { prisma } from '../prisma';
import { DEFAULT_SITE_NAME, environmentRooms, type Room, type Site } from './config';
import type { NewRoomInput, RoomUpdateInput } from './managers';
import { BookingError } from './rules';

/**
 * Room catalog. Sites (sedes) are the companies of SynerLink (dbo.company):
 * every company is listed, even without rooms, so the room managers can add
 * rooms to any of them. Rooms live in dbo.room (raw SQL, no Prisma model),
 * created by scripts/rooms/02-rooms-catalog.sql; soft delete with is_active = 0.
 *
 * Bootstrap: while dbo.room has NO rows at all, the rooms in SALAS_ROOMS are
 * imported once into the GSS company. If the table does not exist yet (script
 * not run), the module keeps working read-only from SALAS_ROOMS and the
 * create/delete buttons are disabled.
 */

interface RoomRow {
  roomKey: string;
  mailbox: string;
  name: string;
  windowDays: number;
  companyId: number;
  companyName: string;
}

export interface Catalog {
  rooms: Room[];
  sites: Site[];
  /** false when dbo.room does not exist (SALAS_ROOMS fallback). */
  persistent: boolean;
}

function toRoom(r: RoomRow): Room {
  return {
    id: r.roomKey,
    mailbox: r.mailbox,
    name: r.name,
    windowDays: Number(r.windowDays),
    siteId: Number(r.companyId),
    siteName: r.companyName,
  };
}

async function listCompanies(): Promise<Site[]> {
  const rows = await prisma.company.findMany({
    select: { id_company: true, company: true },
    orderBy: { company: 'asc' },
  });
  return rows.map((c) => ({ id: c.id_company, name: c.company }));
}

/** Company that receives the SALAS_ROOMS rooms on bootstrap: GSS, else the first one. */
export function pickDefaultCompany(companies: Site[]): Site | null {
  const gss = companies.find((c) => /\bgss\b|group shared/i.test(c.name));
  return gss ?? companies[0] ?? null;
}

async function readActiveRooms(): Promise<Room[]> {
  const rows = await prisma.$queryRaw<RoomRow[]>`
    SELECT r.room_key AS roomKey, r.mailbox AS mailbox, r.name AS name,
           r.window_days AS windowDays, c.id_company AS companyId, c.company AS companyName
    FROM dbo.room r
    JOIN dbo.company c ON c.id_company = r.id_company
    WHERE r.is_active = 1
    ORDER BY c.company, r.name
  `;
  return rows.map(toRoom);
}

async function bootstrapFromEnvironment(companies: Site[]): Promise<void> {
  const count = await prisma.$queryRaw<Array<{ n: number }>>`SELECT COUNT(*) AS n FROM dbo.room`;
  if (Number(count[0]?.n ?? 0) > 0) return;
  const envRooms = environmentRooms();
  const target = pickDefaultCompany(companies);
  if (envRooms.length === 0 || !target) return;
  for (const r of envRooms) {
    try {
      await prisma.$executeRaw`
        INSERT INTO dbo.room (id_company, room_key, mailbox, name, window_days, is_active, created_by)
        VALUES (${target.id}, ${r.id}, ${r.mailbox}, ${r.name}, ${r.windowDays}, 1, ${'system'})
      `;
    } catch {
      /* another request imported it first (unique mailbox): ignore */
    }
  }
}

/** Every company as a site, plus the active rooms. Falls back to SALAS_ROOMS if dbo.room is missing. */
export async function loadCatalog(): Promise<Catalog> {
  const companies = await listCompanies();
  try {
    await bootstrapFromEnvironment(companies);
    const rooms = await readActiveRooms();
    return { rooms, sites: companies, persistent: true };
  } catch (err) {
    console.error('[rooms] catalog table not available, using SALAS_ROOMS:', err instanceof Error ? err.message : err);
    const target = pickDefaultCompany(companies);
    const rooms = environmentRooms().map((r) => ({
      ...r,
      siteId: target?.id ?? 0,
      siteName: target?.name ?? DEFAULT_SITE_NAME,
    }));
    return { rooms, sites: companies, persistent: false };
  }
}

const NOT_READY = 'El catálogo de salas aún no está creado en la base de datos (falta el script 02-rooms-catalog.sql).';

/**
 * Creates (or reactivates) a room in a company. The mailbox must already exist
 * in Microsoft 365 as a room resource: the caller verifies it with Graph first.
 */
export async function createRoom(input: NewRoomInput, by: string): Promise<Room> {
  const catalog = await loadCatalog();
  if (!catalog.persistent) throw new BookingError(NOT_READY, 503);
  const company = catalog.sites.find((s) => s.id === input.companyId);
  if (!company) throw new BookingError('La empresa no existe.', 404);
  const roomKey = input.mailbox.split('@')[0];
  if (catalog.rooms.some((r) => r.mailbox === input.mailbox)) {
    throw new BookingError('Esa sala ya está creada en el módulo.', 409);
  }
  if (catalog.rooms.some((r) => r.id === roomKey)) {
    throw new BookingError(`Ya existe otra sala con el identificador «${roomKey}».`, 409);
  }
  const existing = await prisma.$queryRaw<Array<{ id: number }>>`
    SELECT TOP 1 id_room AS id FROM dbo.room WHERE mailbox = ${input.mailbox}
  `;
  if (existing[0]) {
    await prisma.$executeRaw`
      UPDATE dbo.room
      SET id_company = ${company.id}, room_key = ${roomKey}, name = ${input.name}, window_days = ${input.windowDays},
          is_active = 1, deleted_at = NULL, deleted_by = NULL
      WHERE id_room = ${Number(existing[0].id)}
    `;
  } else {
    await prisma.$executeRaw`
      INSERT INTO dbo.room (id_company, room_key, mailbox, name, window_days, is_active, created_by)
      VALUES (${company.id}, ${roomKey}, ${input.mailbox}, ${input.name}, ${input.windowDays}, 1, ${by})
    `;
  }
  return {
    id: roomKey,
    mailbox: input.mailbox,
    name: input.name,
    windowDays: input.windowDays,
    siteId: company.id,
    siteName: company.name,
  };
}

/** Edits a room's name, company and booking window (the mailbox does not change). */
export async function updateRoom(roomKey: string, input: RoomUpdateInput): Promise<Room> {
  const catalog = await loadCatalog();
  if (!catalog.persistent) throw new BookingError(NOT_READY, 503);
  const key = String(roomKey ?? '').trim().toLowerCase();
  const room = catalog.rooms.find((r) => r.id === key);
  if (!room) throw new BookingError('La sala no existe.', 404);
  const company = catalog.sites.find((s) => s.id === input.companyId);
  if (!company) throw new BookingError('La empresa no existe.', 404);
  await prisma.$executeRaw`
    UPDATE dbo.room
    SET id_company = ${company.id}, name = ${input.name}, window_days = ${input.windowDays}
    WHERE room_key = ${key} AND is_active = 1
  `;
  return { ...room, name: input.name, windowDays: input.windowDays, siteId: company.id, siteName: company.name };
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
