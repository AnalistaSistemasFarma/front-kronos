import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { AVATAR_LADO, MAX_AVATAR_BYTES } from '../../chat/client';
import { buildAgentPhoto } from '../photo-process';
import { sniffPhotoMime } from '../photo-signature';

vi.mock('server-only', () => ({}));

const solid = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#3366aa' } });

/** Random pixels: the worst case for JPEG size. */
function noise(width: number, height: number) {
  const data = Buffer.alloc(width * height * 3);
  let seed = 7;
  for (let i = 0; i < data.length; i += 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    data[i] = seed >> 16;
  }
  return sharp(data, { raw: { width, height, channels: 3 } });
}

describe('buildAgentPhoto', () => {
  it.each(['jpeg', 'png', 'webp'] as const)('turns a %s of any size into a 512x512 JPEG', async (format) => {
    const { bytes, mime } = await buildAgentPhoto(await solid(1600, 900).toFormat(format).toBuffer());
    const meta = await sharp(bytes).metadata();
    expect(mime).toBe('image/jpeg');
    expect(sniffPhotoMime(bytes)).toBe('image/jpeg');
    expect([meta.width, meta.height]).toEqual([AVATAR_LADO, AVATAR_LADO]);
  });

  it('keeps the result under the photo limit even with a noisy image', async () => {
    const source = await noise(1500, 1500).png().toBuffer();
    expect(source.byteLength).toBeGreaterThan(MAX_AVATAR_BYTES);
    const { bytes } = await buildAgentPhoto(source);
    expect(bytes.byteLength).toBeLessThanOrEqual(MAX_AVATAR_BYTES);
  });

  it('drops the metadata (camera, location)', async () => {
    const source = await solid(800, 800).jpeg().withExif({ IFD0: { Make: 'SecretCamera' } }).toBuffer();
    expect(source.includes('SecretCamera')).toBe(true);
    const { bytes } = await buildAgentPhoto(source);
    const meta = await sharp(bytes).metadata();
    expect(meta.exif).toBeUndefined();
    expect(bytes.includes('SecretCamera')).toBe(false);
  });

  it('applies the camera orientation', async () => {
    // Left half red, right half blue; orientation 6 = turn 90 degrees clockwise: red ends on top.
    const blue = await solid(400, 800).png().toBuffer();
    const source = await sharp({ create: { width: 800, height: 800, channels: 3, background: '#ff0000' } })
      .composite([{ input: blue, left: 400, top: 0 }])
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const { bytes } = await buildAgentPhoto(source);
    const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
    for (const x of [100, 400]) {
      expect(at(x, 60)[0]).toBeGreaterThan(200);
      expect(at(x, 450)[2]).toBeGreaterThan(at(x, 450)[0]);
    }
    expect((await sharp(bytes).metadata()).orientation).toBeUndefined();
  });

  it('accepts a photo of more than 10 MB', async () => {
    const source = await noise(2100, 2100).png({ compressionLevel: 0 }).toBuffer();
    expect(source.byteLength).toBeGreaterThan(10 * 1024 * 1024);
    const { bytes } = await buildAgentPhoto(source);
    expect(bytes.byteLength).toBeLessThanOrEqual(MAX_AVATAR_BYTES);
  });

  it('paints transparency white', async () => {
    const source = await sharp({ create: { width: 200, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const { bytes } = await buildAgentPhoto(source);
    const { data } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(250);
  });

  it.each([
    ['SVG', '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><script>alert(1)</script></svg>'],
    ['HTML', '<!doctype html><html><body>hello</body></html>'],
    ['GIF', 'GIF89a..........................'],
    ['a JPEG header without an image', '\xff\xd8\xff\xe0 and nothing else here at all'],
  ])('rejects %s', async (_name, content) => {
    await expect(buildAgentPhoto(Buffer.from(content, 'latin1'))).rejects.toThrow('no es una imagen JPG, PNG o WebP válida');
  });

  it('rejects a decompression bomb by its declared pixels', async () => {
    const bomb = await sharp({ create: { width: 12000, height: 12000, channels: 3, background: '#000' }, limitInputPixels: false }).png().toBuffer();
    expect(bomb.byteLength).toBeLessThan(2 * 1024 * 1024);
    await expect(buildAgentPhoto(bomb)).rejects.toThrow('demasiados píxeles');
  });

  it('rejects a truncated image and a tiny one', async () => {
    const png = await noise(400, 400).png().toBuffer();
    await expect(buildAgentPhoto(png.subarray(0, png.length / 2))).rejects.toThrow('no es una imagen');
    await expect(buildAgentPhoto(await solid(20, 300).png().toBuffer())).rejects.toThrow('muy pequeña');
  });
});
