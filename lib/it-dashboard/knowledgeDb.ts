import { prisma } from '../prisma';
import type { AssetAttachment } from './attachments';
import type { KnowledgeTarget, SoftwareUpdate, SoftwareUpdateInput } from './knowledge';

/** Tables it_knowledge_file and it_software_update (prisma/manual/2026-12-01-it-dashboard-providers-knowledge.sql). */

export async function listKnowledgeFiles(target: KnowledgeTarget, targetId: number): Promise<AssetAttachment[]> {
  const rows = await prisma.$queryRaw<
    Array<{ id: number; fileName: string; mime: string; size: number; note: string | null; createdAt: Date | null; createdBy: string | null }>
  >`
    SELECT id, file_name AS fileName, mime, DATALENGTH(content) AS size, note, created_at AS createdAt, created_by AS createdBy
    FROM it_knowledge_file WHERE target_type = ${target} AND target_id = ${targetId}
    ORDER BY created_at DESC, id DESC
  `;
  return rows.map((r) => ({
    id: Number(r.id),
    assetId: targetId,
    fileName: r.fileName,
    mime: r.mime,
    size: Number(r.size),
    note: r.note ?? '',
    createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
    createdBy: r.createdBy,
  }));
}

export async function loadKnowledgeFile(target: KnowledgeTarget, targetId: number, fileId: number) {
  const rows = await prisma.$queryRaw<Array<{ fileName: string; mime: string; content: Buffer | Uint8Array }>>`
    SELECT file_name AS fileName, mime, content FROM it_knowledge_file
    WHERE id = ${fileId} AND target_type = ${target} AND target_id = ${targetId}
  `;
  return rows[0] ? { fileName: rows[0].fileName, mime: rows[0].mime, content: Buffer.from(rows[0].content) } : null;
}

export async function createKnowledgeFile(
  target: KnowledgeTarget,
  targetId: number,
  f: { fileName: string; mime: string; bytes: Buffer; note: string },
  user: string
): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO it_knowledge_file (target_type, target_id, file_name, mime, content, note, created_at, created_by)
    VALUES (${target}, ${targetId}, ${f.fileName}, ${f.mime}, ${f.bytes}, ${f.note || null}, SYSUTCDATETIME(), ${user})
  `;
}

export async function deleteKnowledgeFile(target: KnowledgeTarget, targetId: number, fileId: number): Promise<boolean> {
  return (
    (await prisma.$executeRaw`DELETE FROM it_knowledge_file WHERE id = ${fileId} AND target_type = ${target} AND target_id = ${targetId}`) > 0
  );
}

export async function listSoftwareUpdates(softwareId: number): Promise<SoftwareUpdate[]> {
  const rows = await prisma.$queryRaw<
    Array<{ id: number; updateDate: Date; version: string | null; description: string | null; createdAt: Date | null; createdBy: string | null }>
  >`
    SELECT id, update_date AS updateDate, version, description, created_at AS createdAt, created_by AS createdBy
    FROM it_software_update WHERE id_software = ${softwareId}
    ORDER BY update_date DESC, id DESC
  `;
  return rows.map((r) => ({
    id: Number(r.id),
    updateDate: new Date(r.updateDate).toISOString().slice(0, 10),
    version: r.version ?? '',
    description: r.description ?? '',
    createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
    createdBy: r.createdBy,
  }));
}

/** Registers an update and keeps the record's current version / last update date in sync. */
export async function createSoftwareUpdate(softwareId: number, v: SoftwareUpdateInput, user: string): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO it_software_update (id_software, update_date, version, description, created_at, created_by)
    VALUES (${softwareId}, CAST(${v.updateDate} AS date), ${v.version || null}, ${v.description || null}, SYSUTCDATETIME(), ${user})
  `;
  await prisma.$executeRaw`
    UPDATE it_software SET
      version = COALESCE(${v.version || null}, version),
      last_update_date = CASE WHEN last_update_date IS NULL OR last_update_date <= CAST(${v.updateDate} AS date)
                              THEN CAST(${v.updateDate} AS date) ELSE last_update_date END
    WHERE id = ${softwareId}
  `;
}

export async function deleteSoftwareUpdate(softwareId: number, id: number): Promise<boolean> {
  return (await prisma.$executeRaw`DELETE FROM it_software_update WHERE id = ${id} AND id_software = ${softwareId}`) > 0;
}
