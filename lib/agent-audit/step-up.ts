/**
 * Step-up gate of the agent audit module (server side).
 *
 * The module requires, on top of its normal permission, the module PIN. A correct PIN
 * unlocks the module for 15 minutes for that user and that session (signed httpOnly
 * cookie, see step-up-token.ts). This file is the server helper used by:
 *   - every API route under /api/chat/auditoria (resolveAuditSessionUser);
 *   - the page layout under /process/chat/auditoria (getAgentAuditStepUpState);
 *   - the unlock endpoint /api/security/step-up/agent-audit.
 * The middleware applies the same check first (step-up-gate.ts).
 */
import 'server-only';
import { cookies, headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { NO_STORE, resolveSessionUser, type ChatSessionUser } from '../chat/http';
import { pinFingerprint, readPinHash } from './pin-hash';
import {
  AGENT_AUDIT_STEP_UP_COOKIE,
  AGENT_AUDIT_STEP_UP_TTL_MS,
  sessionBinding,
  signStepUpToken,
  verifyStepUpToken,
} from './step-up-token';
import { STEP_UP_ERROR_CODES, STEP_UP_NOT_CONFIGURED_MESSAGE, STEP_UP_REQUIRED_MESSAGE } from './step-up-gate';

export type StepUpScope = 'agent-audit';

export type AgentAuditStepUpState =
  | { status: 'no-session' }
  | { status: 'not-configured' }
  | { status: 'required'; userId: string; authAt: number }
  | { status: 'unlocked'; userId: string; authAt: number; expiresAt: number };

function appSecret(): string | null {
  return process.env.NEXTAUTH_SECRET || null;
}

/** NextAuth JWT of the current request (route handlers and server components). */
async function readSessionToken(): Promise<Record<string, unknown> | null> {
  const secret = appSecret();
  if (!secret) return null;
  const cookieStore = await cookies();
  const headerList = await headers();
  const token = await getToken({
    // getToken accepts any request-like object with `cookies.getAll()` and `headers`.
    req: { cookies: cookieStore, headers: Object.fromEntries(headerList.entries()) } as unknown as Parameters<typeof getToken>[0]['req'],
    secret,
  });
  return (token as Record<string, unknown> | null) ?? null;
}

export async function getAgentAuditStepUpState(now = Date.now()): Promise<AgentAuditStepUpState> {
  const binding = sessionBinding(await readSessionToken());
  if (!binding) return { status: 'no-session' };
  const pinHash = readPinHash();
  if (!pinHash) return { status: 'not-configured' };
  const unlock = (await cookies()).get(AGENT_AUDIT_STEP_UP_COOKIE)?.value;
  const claims = await verifyStepUpToken(unlock, appSecret(), { ...binding, now, pinFingerprint: pinFingerprint(pinHash) });
  if (!claims) return { status: 'required', ...binding };
  return { status: 'unlocked', ...binding, expiresAt: claims.expiresAt };
}

/** Null when the module is unlocked for this session; otherwise the refusal to return. */
export async function requireStepUp(scope: StepUpScope = 'agent-audit'): Promise<NextResponse | null> {
  void scope; // single scope today; the parameter keeps call sites explicit.
  const state = await getAgentAuditStepUpState();
  if (state.status === 'unlocked') return null;
  if (state.status === 'no-session') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
  }
  if (state.status === 'not-configured') {
    return NextResponse.json(
      { error: STEP_UP_NOT_CONFIGURED_MESSAGE, code: STEP_UP_ERROR_CODES.notConfigured },
      { status: 403, headers: NO_STORE }
    );
  }
  return NextResponse.json({ error: STEP_UP_REQUIRED_MESSAGE, code: STEP_UP_ERROR_CODES.required }, { status: 403, headers: NO_STORE });
}

/**
 * Session user for the agent audit API: the normal session user, and only when the module
 * is unlocked for this same user and session. Null otherwise (the route answers 401).
 * Every session branch of /api/chat/auditoria/** uses this instead of resolveSessionUser.
 */
export async function resolveAuditSessionUser(): Promise<ChatSessionUser | null> {
  const user = await resolveSessionUser();
  if (!user) return null;
  const state = await getAgentAuditStepUpState();
  if (state.status !== 'unlocked' || state.userId !== user.id) return null;
  return user;
}

function secureCookies(): boolean {
  return (process.env.NEXTAUTH_URL ?? '').startsWith('https://');
}

/** Sets the unlock cookie on a response (after a correct PIN). */
export async function setUnlockCookie(
  response: NextResponse,
  binding: { userId: string; authAt: number },
  pinHash: string,
  expiresAt: number
): Promise<void> {
  const secret = appSecret();
  if (!secret) throw new Error('NEXTAUTH_SECRET is not configured');
  const token = await signStepUpToken({ ...binding, expiresAt, pinFingerprint: pinFingerprint(pinHash) }, secret);
  response.cookies.set(AGENT_AUDIT_STEP_UP_COOKIE, token, {
    httpOnly: true,
    secure: secureCookies(),
    sameSite: 'strict',
    path: '/',
    maxAge: Math.floor(AGENT_AUDIT_STEP_UP_TTL_MS / 1000),
  });
}

/** Expiry of an unlock granted now. */
export function unlockExpiry(now = Date.now()): number {
  return now + AGENT_AUDIT_STEP_UP_TTL_MS;
}

export function clearUnlockCookie(response: NextResponse): void {
  response.cookies.set(AGENT_AUDIT_STEP_UP_COOKIE, '', {
    httpOnly: true,
    secure: secureCookies(),
    sameSite: 'strict',
    path: '/',
    maxAge: 0,
  });
}
