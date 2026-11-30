import { prisma } from '../prisma';
import type { AssetAttachment } from './attachments';

/** Table asset_attachment (prisma/manual/2026-11-30-it-dashboard-asset-attachments.sql). */

type Row = {
  id: number;
  assetId: number;
  fileName: string;
  mime: string;
  size: number;
  note: string | null;
  createdAt: Date | null;
  createdBy: string | null;
};

const toAttachment = (r: Row): AssetAttachment => ({
  id: Number(r.id),
  assetId: Number(r.assetId),
  fileName: r.fileName,
  mime: r.mime,
  size: Number(r.size),
  note: r.note ?? '',
  createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
  createdBy: r.createdBy ?? null,
});

export async function listAttachments(assetId: number): Promise<AssetAttachment[]> {
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT id, id_asset AS assetId, file_name AS fileName, mime, DATALENGTH(content) AS size, note,
           created_at AS createdAt, created_by AS createdBy
    FROM asset_attachment WHERE id_asset = ${assetId}
    ORDER BY created_at DESC, id DESC
  `;
  return rows.map(toAttachment);
}

export async function loadAttachmentFile(
  assetId: number,
  fileId: number
): Promise<{ fileName: string; mime: string; content: Buffer } | null> {
  const rows = await prisma.$queryRaw<Array<{ fileName: string; mime: string; content: Buffer | Uint8Array }>>`
    SELECT file_name AS fileName, mime, content FROM asset_attachment WHERE id = ${fileId} AND id_asset = ${assetId}
  `;
  if (!rows[0]) return null;
  return { fileName: rows[0].fileName, mime: rows[0].mime, content: Buffer.from(rows[0].content) };
}

export async function createAttachment(
  assetId: number,
  fileName: string,
  mime: string,
  content: Buffer,
  note: string,
  user: string
): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO asset_attachment (id_asset, file_name, mime, content, note, created_at, created_by)
    VALUES (${assetId}, ${fileName}, ${mime}, ${content}, ${note || null}, SYSUTCDATETIME(), ${user})
  `;
}

export async function deleteAttachment(assetId: number, fileId: number): Promise<boolean> {
  return (await prisma.$executeRaw`DELETE FROM asset_attachment WHERE id = ${fileId} AND id_asset = ${assetId}`) > 0;
}
