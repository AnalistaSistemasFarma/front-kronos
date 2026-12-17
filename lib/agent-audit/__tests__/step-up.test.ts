import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hashPin, pinProblem } from '../../../scripts/agent-audit/set-pin.mjs';
import { parsePinHash, pinFingerprint, pinHashFilePath, readPinHash, verifyPin } from '../pin-hash';
import { agentAuditApiGate, isAgentAuditApiPath, isAgentAuditPagePath, STEP_UP_ERROR_CODES } from '../step-up-gate';
import { AGENT_AUDIT_STEP_UP_TTL_MS, sessionBinding, signStepUpToken, verifyStepUpToken } from '../step-up-token';

const SECRET = 'test-secret-for-step-up-0123456789';
const NOW = 1_800_000_000_000;
const claims = { userId: 'u-1', authAt: 1_799_999_000_000, expiresAt: NOW + AGENT_AUDIT_STEP_UP_TTL_MS, pinFingerprint: 'fp-1' };
const expected = { userId: 'u-1', authAt: claims.authAt, now: NOW };

describe('step-up token', () => {
  it('accepts a token for the same user, session and PIN before it expires', async () => {
    const token = await signStepUpToken(claims, SECRET);
    expect(await verifyStepUpToken(token, SECRET, { ...expected, pinFingerprint: 'fp-1' })).toEqual(claims);
  });

  it('refuses another user, another sign-in, an expired token and another PIN', async () => {
    const token = await signStepUpToken(claims, SECRET);
    expect(await verifyStepUpToken(token, SECRET, { ...expected, userId: 'u-2' })).toBeNull();
    expect(await verifyStepUpToken(token, SECRET, { ...expected, authAt: claims.authAt + 1 })).toBeNull();
    expect(await verifyStepUpToken(token, SECRET, { ...expected, now: claims.expiresAt })).toBeNull();
    expect(await verifyStepUpToken(token, SECRET, { ...expected, pinFingerprint: 'fp-2' })).toBeNull();
  });

  it('refuses a tampered token, another secret, garbage and a missing secret', async () => {
    const token = await signStepUpToken(claims, SECRET);
    const [payload, sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ v: 1, u: 'u-1', a: claims.authAt, e: NOW + 10 * AGENT_AUDIT_STEP_UP_TTL_MS, f: 'fp-1' })).toString('base64url');
    expect(await verifyStepUpToken(`${forged}.${sig}`, SECRET, expected)).toBeNull();
    expect(await verifyStepUpToken(`${payload}.${sig.slice(0, -2)}AA`, SECRET, expected)).toBeNull();
    expect(await verifyStepUpToken(token, 'another-secret', expected)).toBeNull();
    expect(await verifyStepUpToken('not-a-token', SECRET, expected)).toBeNull();
    expect(await verifyStepUpToken(token, '', expected)).toBeNull();
    expect(await verifyStepUpToken(undefined, SECRET, expected)).toBeNull();
  });

  it('refuses a validly signed token that promises more than the TTL', async () => {
    const token = await signStepUpToken({ ...claims, expiresAt: NOW + 3 * AGENT_AUDIT_STEP_UP_TTL_MS }, SECRET);
    expect(await verifyStepUpToken(token, SECRET, expected)).toBeNull();
  });

  it('binds to kronosUserId (or sub) and authAt of the session JWT', () => {
    expect(sessionBinding({ kronosUserId: 'u-1', sub: 'x', authAt: 5 })).toEqual({ userId: 'u-1', authAt: 5 });
    expect(sessionBinding({ sub: 'u-2' })).toEqual({ userId: 'u-2', authAt: 0 });
    expect(sessionBinding({ email: 'a@b.c' })).toBeNull();
    expect(sessionBinding(null)).toBeNull();
  });
});

describe('middleware gate', () => {
  const base = {
    authorization: null,
    token: { kronosUserId: 'u-1', authAt: claims.authAt },
    secret: SECRET,
    now: NOW,
  };

  it('covers the whole API prefix and the page prefix, nothing else', () => {
    expect(isAgentAuditApiPath('/api/chat/auditoria')).toBe(true);
    expect(isAgentAuditApiPath('/api/chat/auditoria/hoja-de-vida/x/pdf')).toBe(true);
    expect(isAgentAuditApiPath('/api/chat/auditoriax')).toBe(false);
    expect(isAgentAuditApiPath('/api/security/step-up/agent-audit')).toBe(false);
    expect(isAgentAuditPagePath('/process/chat/auditoria/inventario')).toBe(true);
    expect(isAgentAuditPagePath('/process/chat')).toBe(false);
  });

  it('refuses without session (401) and without unlock (403 with code)', async () => {
    expect(await agentAuditApiGate({ ...base, pathname: '/api/chat/auditoria', token: null, unlockCookie: null })).toMatchObject({ status: 401 });
    const refusal = await agentAuditApiGate({ ...base, pathname: '/api/chat/auditoria/skills', unlockCookie: null });
    expect(refusal).toMatchObject({ status: 403, body: { code: STEP_UP_ERROR_CODES.required } });
  });

  it('lets a valid unlock through, and refuses one from another session', async () => {
    const token = await signStepUpToken(claims, SECRET);
    expect(await agentAuditApiGate({ ...base, pathname: '/api/chat/auditoria/skills', unlockCookie: token })).toBeNull();
    expect(
      await agentAuditApiGate({ ...base, token: { kronosUserId: 'u-1', authAt: 1 }, pathname: '/api/chat/auditoria/skills', unlockCookie: token })
    ).toMatchObject({ status: 403 });
    expect(await agentAuditApiGate({ ...base, secret: undefined, pathname: '/api/chat/auditoria', unlockCookie: token })).toMatchObject({ status: 403 });
  });

  it('leaves Bearer requests (inventory collector) and other paths to the route', async () => {
    expect(await agentAuditApiGate({ ...base, authorization: 'Bearer abc', pathname: '/api/chat/auditoria/inventario', unlockCookie: null })).toBeNull();
    expect(await agentAuditApiGate({ ...base, pathname: '/api/chat/messages', unlockCookie: null })).toBeNull();
  });
});

describe('PIN hash', () => {
  it('verifies the hash written by the setup script, and only the right PIN', async () => {
    const encoded = hashPin('739164');
    expect(encoded).not.toContain('739164');
    expect(encoded).not.toContain('$');
    expect(parsePinHash(encoded)).not.toBeNull();
    expect(await verifyPin('739164', encoded)).toBe(true);
    expect(await verifyPin('739165', encoded)).toBe(false);
    expect(await verifyPin('', encoded)).toBe(false);
  });

  it('fails closed on missing or malformed hashes', async () => {
    expect(await verifyPin('739164', null)).toBe(false);
    expect(await verifyPin('739164', 'scrypt:v1:16:8:1:abc:def')).toBe(false);
    expect(parsePinHash('$2b$12$abcdefghijklmnopqrstuv')).toBeNull();
    expect(parsePinHash('')).toBeNull();
  });

  it('rejects weak PINs in the setup script', () => {
    expect(pinProblem('12345')).not.toBeNull();
    expect(pinProblem('111111')).not.toBeNull();
    expect(pinProblem('123456')).not.toBeNull();
    expect(pinProblem('654321')).not.toBeNull();
    expect(pinProblem('739164')).toBeNull();
  });

  it('changes the fingerprint when the PIN changes', () => {
    expect(pinFingerprint(hashPin('739164'))).not.toBe(pinFingerprint(hashPin('739164')));
  });

  it('reads the hash file next to the real .env (blue/green symlink) and fails closed without it', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pin-'));
    const colorA = path.join(dir, 'a');
    const colorB = path.join(dir, 'b');
    fs.mkdirSync(colorA);
    fs.mkdirSync(colorB);
    fs.writeFileSync(path.join(colorA, '.env'), 'X=1\n');
    fs.symlinkSync(path.join(colorA, '.env'), path.join(colorB, '.env'));
    const env = {} as NodeJS.ProcessEnv;
    expect(pinHashFilePath(env, colorB)).toBe(path.join(fs.realpathSync(colorA), 'agent-audit-pin.hash'));
    expect(readPinHash({ env, cwd: colorB })).toBeNull();
    const encoded = hashPin('739164');
    fs.writeFileSync(path.join(colorA, 'agent-audit-pin.hash'), `${encoded}\n`);
    expect(readPinHash({ env, cwd: colorB })).toBe(encoded);
    fs.writeFileSync(path.join(colorA, 'agent-audit-pin.hash'), 'garbage\n');
    expect(readPinHash({ env, cwd: colorB })).toBeNull();
    expect(pinHashFilePath({ AGENT_AUDIT_PIN_FILE: 'x/pin.hash' } as unknown as NodeJS.ProcessEnv, colorA)).toBe(path.join(colorA, 'x/pin.hash'));
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('every agent audit API route is gated', () => {
  const root = path.resolve(__dirname, '../../../app/api/chat/auditoria');
  const routes: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(d, e.name));
      else if (e.name === 'route.ts') routes.push(path.join(d, e.name));
    }
  };
  walk(root);

  it('finds the routes', () => {
    expect(routes.length).toBeGreaterThanOrEqual(45);
  });

  it.each(routes.map((r) => [path.relative(root, r), r]))('%s uses the step-up session or only the collector key', (_name, file) => {
    const src = fs.readFileSync(file, 'utf8');
    expect(src).not.toMatch(/\bresolveSessionUser\b|getServerSession|getToken\(/);
    const stepUp = /\bresolveAuditSessionUser\(\)/.test(src);
    const collectorOnly = /\bisCollectorRequest\(/.test(src) && !stepUp;
    expect(stepUp || collectorOnly).toBe(true);
  });
});
