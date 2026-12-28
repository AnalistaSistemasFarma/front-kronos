/** NextAuth v4 session token (JWE, dir + A256GCM) signed with the preview's own secret, for screenshots. */
import { createCipheriv, hkdfSync, randomBytes, randomUUID } from 'node:crypto';

export function sessionToken({ email, secret, hours = 1, now = Date.now() }) {
  const key = Buffer.from(hkdfSync('sha256', secret, '', 'NextAuth.js Generated Encryption Key', 32));
  const header = Buffer.from(JSON.stringify({ alg: 'dir', enc: 'A256GCM' })).toString('base64url');
  const iat = Math.floor(now / 1000);
  const claims = { email, name: 'QA', authAt: now, lastActivityAt: now, iat, exp: iat + hours * 3600, jti: randomUUID() };
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(header));
  const body = Buffer.concat([cipher.update(JSON.stringify(claims)), cipher.final()]);
  return [header, '', iv.toString('base64url'), body.toString('base64url'), cipher.getAuthTag().toString('base64url')].join('.');
}
