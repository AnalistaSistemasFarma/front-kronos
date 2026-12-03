/**
 * Project logo — PURE rules (2026-12-03): no database, network or `server-only`, so the screen and
 * the API share them. The type is detected from the first bytes, never from the file name or the
 * Content-Type the browser sends. SVG is not accepted (it can carry scripts).
 */

/** Max stored size. The browser resizes to LOGO_SIZE_PX before uploading, so a real logo is far smaller. */
export const PROJECT_LOGO_MAX_BYTES = 256 * 1024;

/** Square side, in pixels, the browser resizes to before uploading. */
export const PROJECT_LOGO_SIZE_PX = 256;

export const PROJECT_LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type ProjectLogoType = (typeof PROJECT_LOGO_TYPES)[number];

/** `accept` for the file input. */
export const PROJECT_LOGO_ACCEPT = PROJECT_LOGO_TYPES.join(',');

/** PNG, JPEG or WebP by its signature; null for anything else (SVG, GIF, PDF, text…). */
export function detectProjectLogoType(bytes: Uint8Array): ProjectLogoType | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    return 'image/webp';
  }
  return null;
}

export type ProjectLogoCheck = { ok: true; type: ProjectLogoType } | { ok: false; error: string };

/** User-facing messages are in Spanish. */
export function checkProjectLogo(bytes: Uint8Array): ProjectLogoCheck {
  if (bytes.length === 0) return { ok: false, error: 'El archivo está vacío.' };
  if (bytes.length > PROJECT_LOGO_MAX_BYTES) return { ok: false, error: 'El logo pesa más de 256 KB.' };
  const type = detectProjectLogoType(bytes);
  if (!type) return { ok: false, error: 'El logo debe ser una imagen PNG, JPG o WebP.' };
  return { ok: true, type };
}

/** URL of the logo; `version` (updated_at) busts the browser cache when the logo changes. */
export function projectLogoUrl(idProject: number, version: string): string {
  return `/api/proyectos/${idProject}/logo?v=${encodeURIComponent(version)}`;
}
