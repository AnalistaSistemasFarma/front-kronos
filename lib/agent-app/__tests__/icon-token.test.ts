import { describe, expect, it } from 'vitest';
import { iconExpiry, readIconToken, signIconToken, type IconClaims } from '../icon-token';

const env = { NEXTAUTH_SECRET: 'unit-test-secret-1234567890' };
const claims: IconClaims = { idAgent: 7, version: 'p1700000000000', variant: '192' };
const NOW = Date.UTC(2026, 11, 31, 15, 0, 0);
const HOUR = 3_600_000;

const encode = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

describe('icon token', () => {
  it('gives back what was signed', () => {
    expect(readIconToken(signIconToken(claims, NOW, env), NOW, env)).toEqual(claims);
  });

  it('is the same address during the day and lives between 24 and 48 hours', () => {
    expect(signIconToken(claims, NOW + HOUR, env)).toBe(signIconToken(claims, NOW, env));
    for (const hour of [0, 1, 12, 23]) {
      const at = Date.UTC(2026, 11, 31, hour, 59, 59);
      const life = iconExpiry(at) * 1000 - at;
      expect(life).toBeGreaterThanOrEqual(24 * HOUR);
      expect(life).toBeLessThanOrEqual(48 * HOUR);
    }
  });

  it('refuses an expired token', () => {
    const token = signIconToken(claims, NOW, env);
    expect(readIconToken(token, iconExpiry(NOW) * 1000 - 1, env)).toEqual(claims);
    expect(readIconToken(token, iconExpiry(NOW) * 1000, env)).toBeNull();
  });

  it('refuses the signature of one agent on another agent, version, size or date', () => {
    const signature = signIconToken(claims, NOW, env)!.split('.')[1];
    const expires = iconExpiry(NOW);
    expect(readIconToken(`${encode([7, claims.version, '192', expires])}.${signature}`, NOW, env)).toEqual(claims);
    for (const payload of [
      [8, claims.version, '192', expires],
      [7, 'p1', '192', expires],
      [7, claims.version, '512', expires],
      [7, claims.version, '192', expires + 86_400],
    ]) {
      expect(readIconToken(`${encode(payload)}.${signature}`, NOW, env)).toBeNull();
    }
  });

  it('refuses anything that is not a token', () => {
    const token = signIconToken(claims, NOW, env)!;
    const flipped = token.slice(0, -2) + (token.at(-2) === 'A' ? 'B' : 'A') + token.at(-1);
    for (const value of [undefined, null, 7, '', '.', 'horus', token.split('.')[0], `${token}A`, flipped, 'a'.repeat(5000)]) {
      expect(readIconToken(value, NOW, env)).toBeNull();
    }
  });

  it('signs and accepts nothing without a real secret', () => {
    const token = signIconToken(claims, NOW, env);
    for (const other of [{}, { NEXTAUTH_SECRET: '' }, { NEXTAUTH_SECRET: 'short' }]) {
      expect(signIconToken(claims, NOW, other)).toBeNull();
      expect(readIconToken(token, NOW, other)).toBeNull();
    }
    expect(readIconToken(token, NOW, { NEXTAUTH_SECRET: 'another-server-secret-123' })).toBeNull();
  });
});
