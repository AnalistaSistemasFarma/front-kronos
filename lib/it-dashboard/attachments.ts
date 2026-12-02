/**
 * Dashboard TI - files attached to an asset (table asset_attachment): invoices,
 * maintenance reports, photos of the work, etc. Pure helpers (no DB).
 */

/** Max size of one file (bytes). */
export const ATTACHMENT_MAX_BYTES = 8 * 1024 * 1024;
export const ATTACHMENT_NOTE_LIMIT = 200;

/** Allowed extensions and their MIME type. Executables and scripts are never accepted. */
export const ATTACHMENT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  txt: 'text/plain',
  zip: 'application/zip',
};

export const ATTACHMENT_ACCEPT = Object.keys(ATTACHMENT_TYPES)
  .map((e) => `.${e}`)
  .join(',');

export interface AssetAttachment {
  id: number;
  assetId: number;
  fileName: string;
  mime: string;
  size: number;
  note: string;
  createdAt: string | null;
  createdBy: string | null;
}

/** Keeps a safe file name: no folders, no control characters, max 150 chars. */
export function cleanFileName(name: unknown): string {
  const base = String(name ?? '')
    .split(/[\\/]/)
    .pop()!
    .replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (base.length <= 150) return base;
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot) : '';
  return base.slice(0, 150 - ext.length) + ext;
}

export const extensionOf = (name: string) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

export type AttachmentParse =
  | { ok: true; fileName: string; mime: string; bytes: Buffer; note: string }
  | { ok: false; error: string };

/** Validates { fileName, data: base64, note } from POST /api/it-dashboard/assets/[id]/attachments. */
export function parseAttachment(body: unknown): AttachmentParse {
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const fileName = cleanFileName(src.fileName);
  if (!fileName) return { ok: false, error: 'Falta el nombre del archivo.' };
  const mime = ATTACHMENT_TYPES[extensionOf(fileName)];
  if (!mime) return { ok: false, error: 'Tipo de archivo no permitido. Use PDF, imagen, Word, Excel, CSV, TXT o ZIP.' };
  const data = typeof src.data === 'string' ? src.data.replace(/^data:[^;]*;base64,/, '').replace(/\s/g, '') : '';
  if (!data || !/^[A-Za-z0-9+/=]+$/.test(data)) return { ok: false, error: 'No se recibió el archivo.' };
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length === 0) return { ok: false, error: 'El archivo está vacío.' };
  if (bytes.length > ATTACHMENT_MAX_BYTES) return { ok: false, error: 'El archivo supera el máximo de 8 MB.' };
  const note = String(src.note ?? '').trim();
  if (note.length > ATTACHMENT_NOTE_LIMIT) return { ok: false, error: `La descripción admite máximo ${ATTACHMENT_NOTE_LIMIT} caracteres.` };
  return { ok: true, fileName, mime, bytes, note };
}

/** «1,2 MB» / «350 KB». */
export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
