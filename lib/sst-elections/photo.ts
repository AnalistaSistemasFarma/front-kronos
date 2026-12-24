import { MAX_PHOTO_BYTES } from './constants';

/**
 * Candidate photo sent by the internal screen as a data URL (already resized to ~512 px in the browser).
 * The real format is checked from the first bytes, never trusted from the browser.
 */

const SIGNATURES: { type: string; test: (b: Buffer) => boolean }[] = [
  { type: 'image/webp', test: (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
  { type: 'image/jpeg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: 'image/png', test: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a },
];

export type ParsedPhoto = { bytes: Buffer; type: string };

/** null = no photo sent; { error } when invalid. */
export function parsePhotoDataUrl(value: unknown): ParsedPhoto | { error: string } | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return { error: 'La foto no es válida.' };
  const m = /^data:image\/(?:webp|jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(value);
  if (!m) return { error: 'La foto debe ser una imagen JPG, PNG o WebP.' };
  const bytes = Buffer.from(m[1], 'base64');
  if (bytes.length === 0) return { error: 'La foto está vacía.' };
  if (bytes.length > MAX_PHOTO_BYTES) return { error: 'La foto pesa más de 400 KB.' };
  const sig = SIGNATURES.find((s) => s.test(bytes));
  if (!sig) return { error: 'La foto debe ser una imagen JPG, PNG o WebP.' };
  return { bytes, type: sig.type };
}
