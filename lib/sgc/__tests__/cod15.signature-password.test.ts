import { readFileSync } from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SECURITY_SETTINGS } from '../../auth/account-security/settings';
import { buildEvidenceFile, buildSignaturePayload } from '../signature/record';
import { signaturePasswordMissing, synerlinkPasswordVerifier } from '../signature/reauth';
import { isRecentLogin, parseSignaturePasswordInput, signaturePasswordDenial, SGC_SIGNATURE_PASSWORD_AUTH_METHOD } from '../signature/signaturePassword';
import { getSignaturePasswordStatus, saveSignaturePassword } from '../db/signaturePassword';
import type { SgcDb } from '../db/catalogs';

/**
 * COD-15 (URS-FIR-02): people who log in with Microsoft (no SynerLink password) re-authenticate at
 * signing with a personal signature password (bcrypt hash, insert-only history, lockout shared with
 * the signing re-authentication).
 */

const root = path.resolve(__dirname, '../../..');
const src = (p: string) => readFileSync(path.join(root, p), 'utf8');
const NOW = new Date('2026-12-15T15:00:00Z');
const STRONG = 'Firma#2026ok';
const settings = { ...DEFAULT_SECURITY_SETTINGS, passwordHistoryCount: 2 };

type UserRow = { password: string | null; role: string; isActive: boolean };

function fakeDb(o: { user?: UserRow | null; hashes?: (string | null)[]; failures?: number } = {}) {
  const rows: { password_hash: string | null; created_at: Date; action?: string }[] = (o.hashes ?? []).map((h) => ({ password_hash: h, created_at: NOW }));
  const audit: { action: string }[] = [];
  const inserted: unknown[][] = [];
  const queryRaw = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join('?');
    if (sql.includes('sp_getapplock')) return [{ r: 0 }];
    if (sql.includes('OBJECT_ID')) return [{ ok: 1 }];
    if (sql.includes('[dbo].[user]')) return o.user === null ? [] : [o.user ?? { password: null, role: 'user', isActive: true }];
    if (sql.includes('[sgc].[signature_password]')) return [...rows].reverse().slice(0, Number(values[0]));
    throw new Error(`unexpected SQL ${sql}`);
  });
  const executeRaw = vi.fn(async (_s: TemplateStringsArray, ...values: unknown[]) => {
    inserted.push(values);
    rows.push({ password_hash: values[1] as string, created_at: NOW, action: values[2] as string });
    return 1;
  });
  const db = {
    $queryRaw: queryRaw,
    $executeRaw: executeRaw,
    sgcAuditLog: {
      count: vi.fn(async () => o.failures ?? 0),
      create: vi.fn(async ({ data }: { data: { action: string } }) => {
        audit.push(data);
        return data;
      }),
    },
  } as Record<string, unknown>;
  db.$transaction = vi.fn(async (fn: (tx: unknown) => unknown) => fn(db));
  return { db: db as unknown as SgcDb, rows, audit, inserted };
}

const actor = { email: 'Ana@OLP.co', ip: '10.0.0.1', userAgent: 'vitest' };
const microsoft = { provider: 'azure-ad', authAt: NOW.getTime() - 60_000 };

describe('COD-15 · pure rules', () => {
  it('parses the form: confirmation must match, change needs the current password', () => {
    expect(parseSignaturePasswordInput({ action: 'set', password: 'x', confirmation: 'x' })).toEqual({ action: 'set', password: 'x', currentPassword: null });
    expect(() => parseSignaturePasswordInput({ action: 'set', password: 'x', confirmation: 'y' })).toThrow(/confirmación no coincide/);
    expect(() => parseSignaturePasswordInput({ action: 'otra', password: 'x', confirmation: 'x' })).toThrow(/Acción inválida/);
    expect(() => parseSignaturePasswordInput({ action: 'change', password: 'x', confirmation: 'x' })).toThrow(/actual/);
    expect(() => parseSignaturePasswordInput({ action: 'set', password: '', confirmation: '' })).toThrow(/nueva contraseña/);
  });

  it('only people without a SynerLink password use it; set needs Microsoft, reset a recent Microsoft sign-in', () => {
    const base = { mode: 'firma' as const, configured: false, microsoftSession: true, recentMicrosoftLogin: true };
    expect(signaturePasswordDenial('set', { ...base, mode: 'cuenta' })).toMatch(/contraseña de SynerLink/);
    expect(signaturePasswordDenial('set', base)).toBeNull();
    expect(signaturePasswordDenial('set', { ...base, microsoftSession: false })).toMatch(/Microsoft/);
    expect(signaturePasswordDenial('set', { ...base, configured: true })).toMatch(/Ya tiene/);
    expect(signaturePasswordDenial('change', base)).toMatch(/defínala primero/);
    expect(signaturePasswordDenial('change', { ...base, configured: true, microsoftSession: false })).toBeNull();
    expect(signaturePasswordDenial('reset', { ...base, configured: true, recentMicrosoftLogin: false })).toMatch(/cierre sesión/);
    expect(signaturePasswordDenial('reset', { ...base, configured: true })).toBeNull();
  });

  it('a recent sign-in is within the window', () => {
    expect(isRecentLogin(NOW.getTime() - 14 * 60_000, NOW)).toBe(true);
    expect(isRecentLogin(NOW.getTime() - 16 * 60_000, NOW)).toBe(false);
    expect(isRecentLogin(null, NOW)).toBe(false);
  });

  it('the signature records the re-authentication method', () => {
    const p = buildSignaturePayload({
      idCompany: 3,
      idRequest: 1,
      idTask: 2,
      idTaskAssignee: 3,
      signerEmail: 'ana@olp.co',
      signerName: 'Ana',
      meaning: 'aprobo',
      reason: 'Apruebo el documento.',
      signedAt: NOW,
      content: { kind: 'borrador_adjunto', ref: 'adjunto:1', name: 'a.docx', sha256: 'a'.repeat(64) },
      masterSha256: null,
      ip: null,
      userAgent: null,
      authMethod: SGC_SIGNATURE_PASSWORD_AUTH_METHOD,
    });
    expect(p.authMethod).toBe('contrasena_firma');
    expect(new TextDecoder().decode(buildEvidenceFile(p).bytes)).toContain('contraseña de firma personal');
  });
});

describe('COD-15 · verification at signing', () => {
  it('account password users keep using it; Microsoft users use the signature password', async () => {
    const accountHash = await bcrypt.hash('Cuenta#1', 4);
    const sigHash = await bcrypt.hash(STRONG, 4);
    expect(await synerlinkPasswordVerifier(fakeDb({ user: { password: accountHash, role: 'user', isActive: true }, hashes: [sigHash] }).db)('ana@olp.co', 'Cuenta#1')).toBe(true);
    expect(await synerlinkPasswordVerifier(fakeDb({ user: { password: accountHash, role: 'user', isActive: true }, hashes: [sigHash] }).db)('ana@olp.co', STRONG)).toBe(false);
    expect(await synerlinkPasswordVerifier(fakeDb({ hashes: [sigHash] }).db)('ana@olp.co', STRONG)).toBe(SGC_SIGNATURE_PASSWORD_AUTH_METHOD);
    expect(await synerlinkPasswordVerifier(fakeDb({ hashes: [sigHash] }).db)('ana@olp.co', 'otra')).toBe(false);
    // A reset (NULL hash) leaves no usable signature password.
    expect(await synerlinkPasswordVerifier(fakeDb({ hashes: [sigHash, null] }).db)('ana@olp.co', STRONG)).toBe(false);
    expect(await synerlinkPasswordVerifier(fakeDb({ user: { password: null, role: 'user', isActive: false }, hashes: [sigHash] }).db)('ana@olp.co', STRONG)).toBe(false);
    expect(await synerlinkPasswordVerifier(fakeDb({ user: { password: null, role: 'supplier', isActive: true }, hashes: [sigHash] }).db)('ana@olp.co', STRONG)).toBe(false);
  });

  it('flags a Microsoft user without a signature password (signing asks to define it first)', async () => {
    expect(await signaturePasswordMissing(fakeDb().db)('ana@olp.co')).toBe(true);
    expect(await signaturePasswordMissing(fakeDb({ hashes: ['$2a$04$x'] }).db)('ana@olp.co')).toBe(false);
    expect(await signaturePasswordMissing(fakeDb({ user: { password: 'h', role: 'user', isActive: true } }).db)('ana@olp.co')).toBe(false);
    expect(await signaturePasswordMissing(fakeDb({ user: null }).db)('ana@olp.co')).toBe(false);
  });
});

describe('COD-15 · set, change and reset', () => {
  it('sets it once with the Microsoft session: bcrypt hash, insert only, audited', async () => {
    const f = fakeDb();
    const status = await saveSignaturePassword(f.db, { action: 'set', password: STRONG, confirmation: STRONG }, actor, microsoft, settings, NOW);
    expect(status).toMatchObject({ mode: 'firma', configured: true, microsoftSession: true });
    expect(f.inserted).toHaveLength(1);
    const [email, hash, action, by] = f.inserted[0] as string[];
    expect([email, action, by]).toEqual(['ana@olp.co', 'set', 'ana@olp.co']);
    expect(hash).not.toContain(STRONG);
    expect(await bcrypt.compare(STRONG, hash)).toBe(true);
    expect(f.audit.map((a) => a.action)).toEqual(['firma.contrasena_definida']);
    await expect(saveSignaturePassword(f.db, { action: 'set', password: STRONG, confirmation: STRONG }, actor, microsoft, settings, NOW)).rejects.toMatchObject({ status: 409 });
  }, 20_000);

  it('refuses without a Microsoft session, for account-password users and weak passwords', async () => {
    await expect(saveSignaturePassword(fakeDb().db, { action: 'set', password: STRONG, confirmation: STRONG }, actor, { provider: 'credentials', authAt: NOW.getTime() }, settings, NOW)).rejects.toMatchObject({ status: 409 });
    await expect(saveSignaturePassword(fakeDb({ user: { password: 'h', role: 'user', isActive: true } }).db, { action: 'set', password: STRONG, confirmation: STRONG }, actor, microsoft, settings, NOW)).rejects.toMatchObject({ status: 409 });
    await expect(saveSignaturePassword(fakeDb().db, { action: 'set', password: 'corta', confirmation: 'corta' }, actor, microsoft, settings, NOW)).rejects.toThrow(/al menos 8 caracteres/);
  });

  it('change needs the current signature password; a wrong one counts in the signing lockout', async () => {
    const f = fakeDb({ hashes: [await bcrypt.hash(STRONG, 4)] });
    await expect(saveSignaturePassword(f.db, { action: 'change', password: 'Nueva#2026x', confirmation: 'Nueva#2026x', currentPassword: 'mala' }, actor, { provider: null, authAt: null }, settings, NOW)).rejects.toMatchObject({ status: 403 });
    expect(f.audit.map((a) => a.action)).toEqual(['firma.reautenticacion_fallida']);
    expect(f.inserted).toHaveLength(0);
    await expect(saveSignaturePassword(f.db, { action: 'change', password: STRONG, confirmation: STRONG, currentPassword: STRONG }, actor, { provider: null, authAt: null }, settings, NOW)).rejects.toThrow(/no puede ser igual/);
    await saveSignaturePassword(f.db, { action: 'change', password: 'Nueva#2026x', confirmation: 'Nueva#2026x', currentPassword: STRONG }, actor, { provider: null, authAt: null }, settings, NOW);
    expect((f.inserted[0] as string[])[2]).toBe('change');
    const locked = fakeDb({ hashes: [await bcrypt.hash(STRONG, 4)], failures: 5 });
    await expect(saveSignaturePassword(locked.db, { action: 'change', password: 'Nueva#2026x', confirmation: 'Nueva#2026x', currentPassword: STRONG }, actor, microsoft, settings, NOW)).rejects.toMatchObject({ status: 429 });
  }, 20_000);

  it('reset (forgotten) needs a recent Microsoft sign-in', async () => {
    const f = fakeDb({ hashes: [await bcrypt.hash(STRONG, 4)] });
    await expect(saveSignaturePassword(f.db, { action: 'reset', password: 'Nueva#2026x', confirmation: 'Nueva#2026x' }, actor, { provider: 'azure-ad', authAt: NOW.getTime() - 60 * 60_000 }, settings, NOW)).rejects.toMatchObject({ status: 409 });
    await saveSignaturePassword(f.db, { action: 'reset', password: 'Nueva#2026x', confirmation: 'Nueva#2026x' }, actor, microsoft, settings, NOW);
    expect((f.inserted[0] as string[])[2]).toBe('reset');
    expect(f.audit.map((a) => a.action)).toEqual(['firma.contrasena_restablecida']);
  }, 20_000);

  it('status shows the mode, the policy and whether it is configured', async () => {
    const s = await getSignaturePasswordStatus(fakeDb().db, 'ana@olp.co', microsoft, settings, NOW);
    expect(s).toMatchObject({ mode: 'firma', configured: false, microsoftSession: true, recentMicrosoftLogin: true });
    expect(s.policy[0]).toMatch(/Mínimo 8 caracteres/);
  });
});

describe('COD-15 · wiring and SQL', () => {
  it('signing passes the method and asks Microsoft users without a signature password to define it', () => {
    const sig = src('lib/sgc/db/signatures.ts');
    expect(sig).toContain("if (deps.signaturePasswordMissing && (await deps.signaturePasswordMissing(email))) return 'sin_contrasena' as const;");
    expect(sig).toContain('authMethod: SGC_SIGNATURE_PASSWORD_AUTH_METHOD');
    expect(src('lib/sgc/signature/deps.ts')).toContain('signaturePasswordMissing: signaturePasswordMissing(prisma)');
    expect(src('components/sgc/signature/SgcSignModal.tsx')).toContain("signaturePasswordMode ? 'Contraseña de firma' : 'Contraseña de SynerLink'");
  });

  it('the SQL scripts are additive, idempotent, guarded by DB_NAME() and insert only', () => {
    const test = src('prisma/manual/2026-12-15-sgc-signature-password-TEST.sql');
    const prod = src('prisma/manual/2026-12-15-sgc-signature-password-PROD.sql');
    expect(test).toContain("IF DB_NAME() <> N'KRONOSDB_PRUEBAS'");
    expect(prod).toContain("IF DB_NAME() <> N'KRONOSDB'");
    for (const s of [test, prod]) {
      expect(s).toMatch(/IF OBJECT_ID\(N'sgc\.signature_password', N'U'\) IS NULL/);
      expect(s).toMatch(/INSTEAD OF UPDATE, DELETE/);
      expect(s).not.toMatch(/DROP |ALTER TABLE/);
    }
  });
});
