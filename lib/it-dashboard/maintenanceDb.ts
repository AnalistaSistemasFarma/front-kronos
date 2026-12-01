import { prisma } from '../prisma';
import type { MaintenanceInput, MaintenanceKind, MaintenanceLog } from './maintenance';

/**
 * Table asset_maintenance (prisma/manual/2026-11-27-it-dashboard-maintenance.sql).
 * Evidence files live in asset_attachment with id_maintenance (2026-12-01).
 */

type Row = {
  id: number;
  assetId: number;
  date: Date;
  kind: string;
  notes: string | null;
  createdAt: Date | null;
  createdBy: string | null;
};

/** Log of an asset, newest maintenance first, with its evidence files. */
export async function loadMaintenance(assetId: number): Promise<MaintenanceLog[]> {
  const [rows, files] = await Promise.all([
    prisma.$queryRaw<Row[]>`
      SELECT id, id_asset AS assetId, maintenance_date AS date, kind, notes,
             created_at AS createdAt, created_by AS createdBy
      FROM asset_maintenance
      WHERE id_asset = ${assetId}
      ORDER BY maintenance_date DESC, id DESC
    `,
    prisma.$queryRaw<Array<{ id: number; maintenanceId: number; fileName: string }>>`
      SELECT id, id_maintenance AS maintenanceId, file_name AS fileName
      FROM asset_attachment WHERE id_asset = ${assetId} AND id_maintenance IS NOT NULL
    `,
  ]);
  return rows.map((r) => ({
    id: Number(r.id),
    assetId: Number(r.assetId),
    date: new Date(r.date).toISOString().slice(0, 10),
    kind: r.kind as MaintenanceKind,
    notes: r.notes ?? '',
    createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
    createdBy: r.createdBy ?? null,
    files: files.filter((f) => Number(f.maintenanceId) === Number(r.id)).map((f) => ({ id: Number(f.id), fileName: f.fileName })),
  }));
}

export async function createMaintenance(
  assetId: number,
  input: MaintenanceInput,
  user: string,
  file: { fileName: string; mime: string; bytes: Buffer; note: string } | null = null
): Promise<void> {
  const rows = await prisma.$queryRaw<Array<{ id: number }>>`
    INSERT INTO asset_maintenance (id_asset, maintenance_date, kind, notes, created_at, created_by)
    OUTPUT INSERTED.id
    VALUES (${assetId}, CAST(${input.date} AS date), ${input.kind}, ${input.notes || null}, SYSUTCDATETIME(), ${user})
  `;
  const maintenanceId = rows[0] ? Number(rows[0].id) : null;
  if (file && maintenanceId) {
    await prisma.$executeRaw`
      INSERT INTO asset_attachment (id_asset, id_maintenance, file_name, mime, content, note, created_at, created_by)
      VALUES (${assetId}, ${maintenanceId}, ${file.fileName}, ${file.mime}, ${file.bytes}, ${file.note}, SYSUTCDATETIME(), ${user})
    `;
  }
}
