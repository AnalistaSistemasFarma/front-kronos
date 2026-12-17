/**
 * Agent audit module PIN: hash format, verification and where the hash lives.
 *
 * Only a scrypt hash of the PIN is stored, never the PIN. Format (one line, no `$` so it is
 * safe in any env/dotenv tool):
 *
 *   scrypt:v1:<N>:<r>:<p>:<salt base64url>:<hash base64url>
 *
 * The hash is written by `scripts/agent-audit/set-pin.mjs` (run on the server by the PIN
 * owners) into a file next to the real `.env` (blue/green colors share it through the .env
 * symlink), so it is read at runtime: setting or changing the PIN needs no restart.
 *
 * FAIL CLOSED: with no file, an empty file or a malformed hash, the module stays locked for
 * everyone ("PIN de auditoría no configurado").
 */
import 'server-only';
import { createHash, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const PIN_HASH_FILE_NAME = 'agent-audit-pin.hash';

const MIN_LOG_N = 14;
const MAX_LOG_N = 20;
const MIN_SALT_BYTES = 16;
const HASH_BYTES = 32;

export interface ParsedPinHash {
  N: number;
  r: number;
  p: number;
  salt: Buffer;
  hash: Buffer;
}

function decodeBase64Url(value: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  return Buffer.from(value, 'base64url');
}

export function parsePinHash(encoded: string | null | undefined): ParsedPinHash | null {
  const parts = String(encoded ?? '').trim().split(':');
  if (parts.length !== 7 || parts[0] !== 'scrypt' || parts[1] !== 'v1') return null;
  const [N, r, p] = [Number(parts[2]), Number(parts[3]), Number(parts[4])];
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return null;
  const logN = Math.log2(N);
  if (!Number.isInteger(logN) || logN < MIN_LOG_N || logN > MAX_LOG_N) return null;
  if (r < 8 || r > 32 || p < 1 || p > 4) return null;
  const salt = decodeBase64Url(parts[5]);
  const hash = decodeBase64Url(parts[6]);
  if (!salt || salt.length < MIN_SALT_BYTES || !hash || hash.length !== HASH_BYTES) return null;
  return { N, r, p, salt, hash };
}

function scrypt(pin: string, salt: Buffer, N: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(pin.normalize('NFC'), salt, HASH_BYTES, { N, r, p, maxmem: 256 * N * r + 16 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key)
    );
  });
}

/** Constant-time check of a PIN against the stored hash. False for a malformed hash. */
export async function verifyPin(pin: string, encoded: string | null | undefined): Promise<boolean> {
  const parsed = parsePinHash(encoded);
  if (!parsed || typeof pin !== 'string' || pin.length === 0 || pin.length > 128) return false;
  const candidate = await scrypt(pin, parsed.salt, parsed.N, parsed.r, parsed.p);
  return candidate.length === parsed.hash.length && timingSafeEqual(candidate, parsed.hash);
}

/** Short public fingerprint of the configured hash (binds unlock cookies to the current PIN). */
export function pinFingerprint(encoded: string): string {
  return createHash('sha256').update(encoded.trim()).digest('base64url').slice(0, 22);
}

/**
 * Path of the hash file: AGENT_AUDIT_PIN_FILE when set (relative to the working directory),
 * otherwise next to the real `.env` (following the blue/green symlink), otherwise the
 * working directory.
 */
export function pinHashFilePath(env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): string {
  const override = (env.AGENT_AUDIT_PIN_FILE ?? '').trim();
  if (override) return path.resolve(cwd, override);
  try {
    const realEnv = fs.realpathSync(path.join(cwd, '.env'));
    return path.join(path.dirname(realEnv), PIN_HASH_FILE_NAME);
  } catch {
    return path.join(cwd, PIN_HASH_FILE_NAME);
  }
}

const CACHE_TTL_MS = 5_000;
let cache: { at: number; value: string | null } | null = null;

/** The configured, well-formed PIN hash, or null (module locked). Cached a few seconds. */
export function readPinHash(options: { fresh?: boolean; env?: NodeJS.ProcessEnv; cwd?: string } = {}): string | null {
  const now = Date.now();
  if (!options.fresh && !options.env && !options.cwd && cache && now - cache.at < CACHE_TTL_MS) return cache.value;
  let value: string | null = null;
  try {
    const raw = fs.readFileSync(pinHashFilePath(options.env, options.cwd), 'utf8').trim();
    value = parsePinHash(raw) ? raw : null;
  } catch {
    value = null;
  }
  if (!options.env && !options.cwd) cache = { at: now, value };
  return value;
}

export function clearPinHashCache(): void {
  cache = null;
}
