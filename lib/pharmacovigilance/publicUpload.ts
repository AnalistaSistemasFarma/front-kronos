import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Evidence uploads of the PUBLIC vigilance forms (photos/video of the failure). The submit route
 * returns a short-lived token signed with NEXTAUTH_SECRET that only allows attaching files to the
 * request just created from that form; the upload route checks it before writing to OneDrive.
 */

export const UPLOAD_TOKEN_TTL_MS = 30 * 60_000;
export const MAX_EVIDENCE_FILES = 5;
/** One file per request: IIS rejects bodies above ~28 MB by default. */
export const MAX_EVIDENCE_BYTES = 25 * 1024 * 1024;

const ALLOWED: Record<string, string[]> = {
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  png: ['image/png'],
  webp: ['image/webp'],
  heic: ['image/heic', 'image/heif'],
  heif: ['image/heif', 'image/heic'],
  pdf: ['application/pdf'],
  mp4: ['video/mp4'],
  mov: ['video/quicktime'],
  webm: ['video/webm'],
  '3gp': ['video/3gpp'],
};

/** For the file picker `accept` attribute. */
export const EVIDENCE_ACCEPT = Object.keys(ALLOWED)
  .map((ext) => `.${ext}`)
  .join(',');

export function evidenceFileError(name: string, type: string, size: number): string | null {
  const ext = (name.split('.').pop() ?? '').toLowerCase();
  const types = ALLOWED[ext];
  if (!types) return `${name}: solo se aceptan fotos, video o PDF.`;
  // Browsers sometimes send no type (e.g. .heic); when present it must agree with the extension.
  if (type && type !== 'application/octet-stream' && !types.includes(type.toLowerCase())) {
    return `${name}: el tipo de archivo no coincide con su extensión.`;
  }
  if (size <= 0) return `${name}: el archivo está vacío.`;
  if (size > MAX_EVIDENCE_BYTES) return `${name}: supera el máximo de 25 MB.`;
  return null;
}

function sign(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(`pv-evidence:${payload}`).digest('base64url');
}

export function createUploadToken(secret: string, requestId: number, processId: number, now = Date.now()): string {
  const payload = `${requestId}.${processId}.${now + UPLOAD_TOKEN_TTL_MS}`;
  return `${payload}.${sign(secret, payload)}`;
}

/** The request id the token allows, or null when it is forged, expired or for another form. */
export function verifyUploadToken(secret: string, token: unknown, processId: number, now = Date.now()): number | null {
  if (typeof token !== 'string' || token.length > 200) return null;
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [req, proc, exp, mac] = parts;
  const expected = sign(secret, `${req}.${proc}.${exp}`);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (Number(proc) !== processId || !(Number(exp) > now)) return null;
  const requestId = Number(req);
  return Number.isInteger(requestId) && requestId > 0 ? requestId : null;
}
