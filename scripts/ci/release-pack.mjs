/**
 * Encrypts and decrypts the compiled release that travels as an artifact of a PUBLIC repository.
 *   BUILD_KEY=... node scripts/ci/release-pack.mjs seal <in> <out>
 *   BUILD_KEY=... node scripts/ci/release-pack.mjs open <in> <out>
 * Format: "SLR1" + salt (16) + iv (12) + tag (16) + data (gzip, AES-256-GCM).
 * `open` writes the output only when the whole file is authentic.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';

const MAGIC = Buffer.from('SLR1');

export function seal(data, secret) {
  if (!secret) throw new Error('BUILD_KEY is empty');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', scryptSync(secret, salt, 32), iv);
  const body = Buffer.concat([cipher.update(gzipSync(data, { level: 6 })), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

export function open(packed, secret) {
  if (!secret) throw new Error('BUILD_KEY is empty');
  if (!packed.subarray(0, 4).equals(MAGIC)) throw new Error('not a release package');
  const decipher = createDecipheriv('aes-256-gcm', scryptSync(secret, packed.subarray(4, 20), 32), packed.subarray(20, 32));
  decipher.setAuthTag(packed.subarray(32, 48));
  return gunzipSync(Buffer.concat([decipher.update(packed.subarray(48)), decipher.final()]));
}

const [action, from, to] = process.argv.slice(2);
if (action === 'seal' || action === 'open') {
  writeFileSync(to, (action === 'seal' ? seal : open)(readFileSync(from), process.env.BUILD_KEY));
}
