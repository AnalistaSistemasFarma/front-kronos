import { describe, expect, it, vi } from 'vitest';
import { SGC_SHARED_ACCOUNT_DENIAL, isSgcWriteRequest, normalizeSharedAccountInput, restrictSharedAccess, sharedAccountWriteDenial } from '../sharedAccounts';
import { addSharedAccount, deactivateSharedAccount, getSharedAccountCompanyIds } from '../db/sharedAccounts';
import type { SgcCompanyAccess } from '../permissions';

/** [COD-09][URS-ACC-01] Shared (non-personal) accounts only consult the SGC. */
const full = (idCompany: number): SgcCompanyAccess => ({ idCompany, companyName: `C${idCompany}`, canRead: true, canManage: true, canQuality: true, canAdminFlows: true });

describe('[COD-09][URS-ACC-01] shared accounts · pure rules', () => {
  it('every non-read method is a write, except the read-only POST routes of the viewer and the iCal link', () => {
    expect(isSgcWriteRequest('GET', '/api/sgc/requests')).toBe(false);
    expect(isSgcWriteRequest('head', '/api/sgc/documents/3')).toBe(false);
    for (const [m, p] of [
      ['POST', '/api/sgc/requests'],
      ['POST', '/api/sgc/requests/5/draft'],
      ['POST', '/api/sgc/tasks/9/sign'],
      ['POST', '/api/sgc/tasks/9/decision'],
      ['POST', '/api/sgc/documents/2/annul'],
      ['POST', '/api/sgc/uncontrolled-copies'],
      ['PUT', '/api/sgc/config/process'],
      ['PATCH', '/api/sgc/company-settings'],
      ['DELETE', '/api/sgc/requests/1/attachments/2'],
      ['POST', '/api/sgc/shared-accounts'],
    ]) {
      expect(isSgcWriteRequest(m, p)).toBe(true);
    }
    expect(isSgcWriteRequest('POST', '/api/sgc/viewer-events')).toBe(false);
    expect(isSgcWriteRequest('POST', '/api/sgc/reading/12/progress')).toBe(false);
    expect(isSgcWriteRequest('POST', '/api/sgc/ical')).toBe(false);
  });

  it('restricts only the companies where the email is shared', () => {
    const out = restrictSharedAccess([full(3), full(4)], new Set([3]));
    expect(out[0]).toEqual({ ...full(3), canManage: false, canQuality: false, canAdminFlows: false, sharedAccount: true });
    expect(out[1]).toEqual(full(4));
  });

  it('a shared account gets the Spanish 403 message on any write; reads and personal accounts pass', () => {
    const shared = restrictSharedAccess([full(3)], new Set([3]));
    expect(sharedAccountWriteDenial('POST', '/api/sgc/tasks/1/sign', shared)).toBe(SGC_SHARED_ACCOUNT_DENIAL);
    expect(SGC_SHARED_ACCOUNT_DENIAL).toBe('Las cuentas compartidas solo pueden consultar el SGC.');
    expect(sharedAccountWriteDenial('GET', '/api/sgc/documents', shared)).toBeNull();
    expect(sharedAccountWriteDenial('POST', '/api/sgc/tasks/1/sign', [full(3)])).toBeNull();
  });

  it('validates the email and the reason', () => {
    expect(normalizeSharedAccountInput({ email: ' Calidad@OLP.co ', reason: 'Buzón genérico de Calidad' })).toEqual({ email: 'calidad@olp.co', reason: 'Buzón genérico de Calidad' });
    expect(() => normalizeSharedAccountInput({ email: 'calidad', reason: 'Buzón genérico' })).toThrow(/correo válido/);
    expect(() => normalizeSharedAccountInput({ email: 'calidad@olp.co', reason: 'x' })).toThrow(/motivo/);
  });
});

describe('[COD-09][URS-ACC-01] shared accounts · database layer', () => {
  const actor = { email: 'Quality@olp.co', ip: '10.0.0.1', userAgent: 'vitest' };
  const fake = (rows: unknown[][]) => {
    const queue = [...rows];
    const tx = {
      $queryRaw: vi.fn(async () => queue.shift() ?? []),
      $executeRaw: vi.fn(async () => 1),
      sgcConfigChangeLog: { create: vi.fn(async () => ({})) },
      sgcAuditLog: { create: vi.fn(async () => ({})) },
    };
    const db = { ...tx, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) };
    return { db: db as never, tx };
  };

  it('reads the active companies of the email; a missing table (script not applied) means none', async () => {
    expect(await getSharedAccountCompanyIds(fake([[{ id_company: 3 }]]).db, 'X@olp.co')).toEqual(new Set([3]));
    const missing = { $queryRaw: vi.fn(async () => Promise.reject(new Error("Invalid object name 'sgc.shared_account'."))) };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await getSharedAccountCompanyIds(missing as never, 'x@olp.co')).toEqual(new Set());
    warn.mockRestore();
    const broken = { $queryRaw: vi.fn(async () => Promise.reject(new Error('timeout'))) };
    await expect(getSharedAccountCompanyIds(broken as never, 'x@olp.co')).rejects.toThrow(/timeout/);
  });

  it('adds with config change log and audit; rejects duplicates and the own account', async () => {
    const f = fake([[{ n: 0 }], [{ id: 7 }]]);
    expect(await addSharedAccount(f.db, 3, { email: 'Calidad@olp.co', reason: 'Buzón genérico de Calidad' }, actor)).toEqual({ id: 7 });
    expect(f.tx.sgcConfigChangeLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ id_company: 3, entity: 'shared_account', entity_id: '7', action: 'shared_account.added', actor_email: 'quality@olp.co' }) });
    expect(f.tx.sgcAuditLog.create).toHaveBeenCalledTimes(1);
    await expect(addSharedAccount(fake([[{ n: 1 }]]).db, 3, { email: 'calidad@olp.co', reason: 'Buzón genérico' }, actor)).rejects.toMatchObject({ status: 409 });
    await expect(addSharedAccount(fake([]).db, 3, { email: 'quality@olp.co', reason: 'Buzón genérico' }, actor)).rejects.toThrow(/su propia cuenta/);
  });

  it('deactivates (never deletes) with reason, change log and audit; other company or inactive rows are rejected', async () => {
    const row = { id_shared_account: 7, id_company: 3, email: 'calidad@olp.co', is_active: true };
    const f = fake([[row]]);
    expect(await deactivateSharedAccount(f.db, 3, 7, { reason: 'Ya es una cuenta personal' }, actor)).toEqual({ ok: true });
    expect(f.tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(f.tx.sgcConfigChangeLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'shared_account.deactivated', entity_id: '7' }) });
    await expect(deactivateSharedAccount(fake([[row]]).db, 4, 7, { reason: 'Otra empresa' }, actor)).rejects.toMatchObject({ status: 404 });
    await expect(deactivateSharedAccount(fake([[{ ...row, is_active: false }]]).db, 3, 7, { reason: 'Otra vez' }, actor)).rejects.toMatchObject({ status: 409 });
    await expect(deactivateSharedAccount(fake([[row]]).db, 3, 7, { reason: 'x' }, actor)).rejects.toThrow(/motivo/);
  });
});
