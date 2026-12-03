import { describe, expect, it } from 'vitest';
import {
  PROJECT_LOGO_MAX_BYTES,
  checkProjectLogo,
  detectProjectLogoType,
  projectLogoUrl,
} from '../logo-rules';

const bytes = (...values: number[]) => new Uint8Array(values);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0);
const WEBP = bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 0);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const GIF = new TextEncoder().encode('GIF89a......');

describe('project logo: type by signature', () => {
  it('accepts PNG, JPEG and WebP by their first bytes', () => {
    expect(detectProjectLogoType(PNG)).toBe('image/png');
    expect(detectProjectLogoType(JPEG)).toBe('image/jpeg');
    expect(detectProjectLogoType(WEBP)).toBe('image/webp');
  });

  it('rejects SVG (can carry scripts), GIF and truncated files', () => {
    expect(detectProjectLogoType(SVG)).toBeNull();
    expect(detectProjectLogoType(GIF)).toBeNull();
    expect(detectProjectLogoType(PNG.slice(0, 4))).toBeNull();
    expect(detectProjectLogoType(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x41, 0x56, 0x49, 0x20))).toBeNull(); // RIFF AVI
  });
});

describe('project logo: checks with messages', () => {
  it('ok for a valid image', () => {
    expect(checkProjectLogo(WEBP)).toEqual({ ok: true, type: 'image/webp' });
  });

  it('empty, too large or another format', () => {
    expect(checkProjectLogo(new Uint8Array())).toMatchObject({ ok: false });
    const big = new Uint8Array(PROJECT_LOGO_MAX_BYTES + 1);
    big.set(PNG);
    expect(checkProjectLogo(big)).toEqual({ ok: false, error: 'El logo pesa más de 256 KB.' });
    expect(checkProjectLogo(SVG)).toEqual({ ok: false, error: 'El logo debe ser una imagen PNG, JPG o WebP.' });
  });

  it('the size limit matches the database CHECK (262144 bytes)', () => {
    expect(PROJECT_LOGO_MAX_BYTES).toBe(262144);
  });
});

describe('project logo: URL', () => {
  it('carries the version so a new logo is a new URL (no stale cache)', () => {
    expect(projectLogoUrl(12, '2026-12-03T15:00:00.000Z')).toBe('/api/proyectos/12/logo?v=2026-12-03T15%3A00%3A00.000Z');
  });
});
