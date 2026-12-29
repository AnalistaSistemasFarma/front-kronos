import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { bearerToken, resetReplayCacheForTests, verifyPortalToken } from './token';
import { cleanFolderName, isPortalPublishMarkerSubprocess, parseTarget } from './constants';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const PUBLIC_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const NOW = 1_800_000_000;

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');

function token(payload: Record<string, unknown>, opts: { alg?: string; key?: typeof privateKey } = {}): string {
  const input = `${b64({ alg: opts.alg ?? 'EdDSA', typ: 'JWT' })}.${b64(payload)}`;
  return `${input}.${sign(null, Buffer.from(input), opts.key ?? privateKey).toString('base64url')}`;
}

function claims(extra: Record<string, unknown> = {}) {
  return {
    iss: 'gss-portal',
    aud: 'synerlink-publications',
    sub: 'cku1abc',
    iat: NOW,
    exp: NOW + 60,
    jti: randomUUID(),
    scope: 'publications:read',
    company: 'RYAN',
    cardCode: 'C900474727',
    ...extra,
  };
}

describe('portal publication token', () => {
  beforeEach(() => resetReplayCacheForTests());

  it('accepts a valid token and returns company and CardCode', () => {
    const r = verifyPortalToken(token(claims()), PUBLIC_PEM, 'publications:read', NOW + 1);
    expect(r).toMatchObject({ ok: true, claims: { company: 'RYAN', cardCode: 'C900474727', scope: 'publications:read' } });
  });

  it('rejects a token signed with another key', () => {
    const r = verifyPortalToken(token(claims(), { key: other.privateKey }), PUBLIC_PEM, 'publications:read', NOW);
    expect(r).toEqual({ ok: false, reason: 'signature' });
  });

  it('rejects a changed payload (signature no longer matches)', () => {
    const [h, , s] = token(claims()).split('.');
    const forged = `${h}.${b64(claims({ cardCode: 'C999' }))}.${s}`;
    expect(verifyPortalToken(forged, PUBLIC_PEM, 'publications:read', NOW).ok).toBe(false);
  });

  it('rejects alg other than EdDSA, wrong issuer or audience', () => {
    expect(verifyPortalToken(token(claims(), { alg: 'none' }), PUBLIC_PEM, 'publications:read', NOW)).toEqual({ ok: false, reason: 'alg' });
    expect(verifyPortalToken(token(claims({ iss: 'x' })), PUBLIC_PEM, 'publications:read', NOW)).toEqual({ ok: false, reason: 'iss' });
    expect(verifyPortalToken(token(claims({ aud: 'gss-sap-api' })), PUBLIC_PEM, 'publications:read', NOW)).toEqual({ ok: false, reason: 'aud' });
  });

  it('rejects expired tokens and lifetimes over 60 s', () => {
    expect(verifyPortalToken(token(claims()), PUBLIC_PEM, 'publications:read', NOW + 200)).toEqual({ ok: false, reason: 'expired' });
    expect(verifyPortalToken(token(claims({ exp: NOW + 3600 })), PUBLIC_PEM, 'publications:read', NOW)).toEqual({ ok: false, reason: 'lifetime' });
  });

  it('rejects a read token used to review, and bad company or CardCode', () => {
    expect(verifyPortalToken(token(claims()), PUBLIC_PEM, 'publications:review', NOW)).toEqual({ ok: false, reason: 'scope' });
    expect(verifyPortalToken(token(claims({ company: 'ryan db' })), PUBLIC_PEM, 'publications:read', NOW)).toEqual({ ok: false, reason: 'company' });
    expect(verifyPortalToken(token(claims({ cardCode: "C1' OR 1=1" })), PUBLIC_PEM, 'publications:read', NOW)).toEqual({ ok: false, reason: 'cardCode' });
  });

  it('accepts each token only once', () => {
    const t = token(claims());
    expect(verifyPortalToken(t, PUBLIC_PEM, 'publications:read', NOW).ok).toBe(true);
    expect(verifyPortalToken(t, PUBLIC_PEM, 'publications:read', NOW)).toEqual({ ok: false, reason: 'replay' });
  });

  it('reads the bearer token from the header', () => {
    const t = token(claims());
    expect(bearerToken(`Bearer ${t}`)).toBe(t);
    expect(bearerToken('Basic abc')).toBe('');
    expect(bearerToken(null)).toBe('');
  });
});

describe('portal publication rules', () => {
  it('parses the national fund target', () => {
    expect(parseTarget('RYAN:C900474727')).toEqual({ company: 'RYAN', cardCode: 'C900474727' });
    expect(parseTarget(' ryan : C1 ')).toEqual({ company: 'RYAN', cardCode: 'C1' });
    expect(parseTarget('C900474727')).toBeNull();
    expect(parseTarget('')).toBeNull();
    expect(parseTarget('RYAN:bad code')).toBeNull();
  });

  it('cleans folder names and rejects path characters', () => {
    expect(cleanFolderName('  Contrato   2027-001 ')).toBe('Contrato 2027-001');
    expect(cleanFolderName('../otro')).toBe('');
    expect(cleanFolderName('a\\b')).toBe('');
    expect(cleanFolderName('')).toBe('');
    expect(cleanFolderName('x'.repeat(121))).toBe('');
  });

  it('treats the publish permission as a menu marker', () => {
    expect(isPortalPublishMarkerSubprocess({ subprocess_url: '/process/export-po-clarification/publish' })).toBe(true);
    expect(isPortalPublishMarkerSubprocess({ subprocess_url: '/process/export-po-clarification' })).toBe(false);
  });
});
