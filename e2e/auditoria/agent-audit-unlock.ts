import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BrowserContext } from '@playwright/test';
import { AGENT_AUDIT_STEP_UP_COOKIE, AGENT_AUDIT_STEP_UP_TTL_MS, signStepUpToken } from '../../lib/agent-audit/step-up-token';

/**
 * Agent audit PIN (step-up) helpers for the e2e suite.
 *
 * The CI server reads a CI-only PIN hash (AGENT_AUDIT_PIN_FILE, a throwaway PIN that exists
 * nowhere else). With no database in CI, the tests that need the module open sign the unlock
 * cookie themselves with the CI NEXTAUTH_SECRET, the same way they sign the session JWT.
 */
export function ciPinHash(): string | null {
  const file = process.env.AGENT_AUDIT_PIN_FILE;
  if (!file) return null;
  try {
    return fs.readFileSync(path.resolve(file), 'utf8').trim() || null;
  } catch {
    return null;
  }
}

/** Same formula as pinFingerprint in lib/agent-audit/pin-hash.ts (that file is server-only). */
export function pinFingerprint(encoded: string): string {
  return createHash('sha256').update(encoded.trim()).digest('base64url').slice(0, 22);
}

export async function unlockToken(secret: string, userId: string, authAt = 0, fingerprint?: string): Promise<string> {
  const hash = ciPinHash();
  return signStepUpToken(
    { userId, authAt, expiresAt: Date.now() + AGENT_AUDIT_STEP_UP_TTL_MS - 5_000, pinFingerprint: fingerprint ?? (hash ? pinFingerprint(hash) : 'none') },
    secret
  );
}

export async function addUnlockCookie(context: BrowserContext, baseURL: string, value: string) {
  const u = new URL(baseURL);
  await context.addCookies([{ name: AGENT_AUDIT_STEP_UP_COOKIE, value, domain: u.hostname, path: '/', httpOnly: true, sameSite: 'Strict' }]);
}
