import { describe, expect, it } from 'vitest';
import { UPLOAD_TOKEN_TTL_MS, createUploadToken, evidenceFileError, verifyUploadToken } from '../publicUpload';

const SECRET = 'test-secret';

describe('public vigilance evidence upload', () => {
  it('accepts its own token only for the same form and before it expires', () => {
    const now = 1_000_000;
    const token = createUploadToken(SECRET, 42, 258, now);
    expect(verifyUploadToken(SECRET, token, 258, now + 1000)).toBe(42);
    expect(verifyUploadToken(SECRET, token, 257, now)).toBeNull();
    expect(verifyUploadToken(SECRET, token, 258, now + UPLOAD_TOKEN_TTL_MS + 1)).toBeNull();
    expect(verifyUploadToken('other-secret', token, 258, now)).toBeNull();
  });

  it('rejects a token edited to point at another request', () => {
    const now = 1_000_000;
    const [, proc, exp, mac] = createUploadToken(SECRET, 42, 258, now).split('.');
    expect(verifyUploadToken(SECRET, `43.${proc}.${exp}.${mac}`, 258, now)).toBeNull();
    expect(verifyUploadToken(SECRET, 'garbage', 258, now)).toBeNull();
    expect(verifyUploadToken(SECRET, null, 258, now)).toBeNull();
  });

  it('only takes photos, video or PDF up to 25 MB', () => {
    expect(evidenceFileError('falla.jpg', 'image/jpeg', 1000)).toBeNull();
    expect(evidenceFileError('video.MP4', 'video/mp4', 20 * 1024 * 1024)).toBeNull();
    expect(evidenceFileError('foto.heic', '', 1000)).toBeNull();
    expect(evidenceFileError('script.exe', 'application/octet-stream', 1000)).toMatch(/fotos, video o PDF/);
    expect(evidenceFileError('falso.jpg', 'text/html', 1000)).toMatch(/no coincide/);
    expect(evidenceFileError('grande.mov', 'video/quicktime', 26 * 1024 * 1024)).toMatch(/25 MB/);
    expect(evidenceFileError('vacio.png', 'image/png', 0)).toMatch(/vacío/);
  });
});
