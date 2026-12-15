import { describe, expect, it } from 'vitest';
import {
  auditEventsSha256,
  auditReviewSignatureHash,
  auditTrailToCsv,
  bogotaDayStart,
  canViewCompanyAudit,
  isPlatformAdminRole,
  parseAuditTrailQuery,
  validateAuditReviewInput,
  type SgcAuditReviewRecord,
} from '../auditTrail';
import type { SgcCompanyAccess } from '../permissions';

const access = (over: Partial<SgcCompanyAccess>): SgcCompanyAccess => ({ idCompany: 3, companyName: 'OLP', canRead: true, canManage: false, canQuality: false, canAdminFlows: false, ...over });

describe('company audit trail access (COD-11)', () => {
  it('Quality of the company sees it; a reader does not', () => {
    expect(canViewCompanyAudit([access({ canQuality: true })], 3, false)).toBe(true);
    expect(canViewCompanyAudit([access({})], 3, false)).toBe(false);
  });

  it('a platform admin sees only companies in their SGC access', () => {
    expect(canViewCompanyAudit([access({})], 3, true)).toBe(true);
    expect(canViewCompanyAudit([access({})], 4, true)).toBe(false);
    expect(canViewCompanyAudit([access({ canQuality: true })], 4, false)).toBe(false);
    expect(isPlatformAdminRole('admin')).toBe(true);
    expect(isPlatformAdminRole('super_user')).toBe(true);
    expect(isPlatformAdminRole('user')).toBe(false);
  });
});

describe('audit trail query', () => {
  it('turns Colombia days into a UTC range [from, to + 1 day)', () => {
    const q = parseAuditTrailQuery(new URLSearchParams('from=2026-12-01&to=2026-12-15&user=%20Ana@OLP.com&document=PR-001&action=documento.&page=2&pageSize=100'));
    expect(q.filters.from?.toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(q.filters.toExclusive?.toISOString()).toBe('2026-12-16T05:00:00.000Z');
    expect(q.filters.user).toBe('ana@olp.com');
    expect(q.filters.documentCode).toBe('PR-001');
    expect(q.filters.action).toBe('documento.');
    expect(q.page).toBe(2);
    expect(q.pageSize).toBe(100);
  });

  it('defaults page size and rejects an inverted range and invalid dates', () => {
    const q = parseAuditTrailQuery(new URLSearchParams('pageSize=5000&page=-1'));
    expect(q.pageSize).toBe(50);
    expect(q.page).toBe(1);
    expect(bogotaDayStart('2026-02-30')).toBeNull();
    expect(() => parseAuditTrailQuery(new URLSearchParams('from=2026-12-10&to=2026-12-01'))).toThrow();
  });

  it('CSV neutralizes formulas and escapes quotes', () => {
    const csv = auditTrailToCsv([{ id: '1', at: '2026-12-15T00:00:00.000Z', actor: 'a@b.co', action: 'x', entity: 'document', entityId: '7', ip: null, detail: '=HYPERLINK("x")' }]);
    expect(csv.startsWith('﻿"fecha_utc"')).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('signed periodic review', () => {
  const raw = { periodFrom: '2026-11-01', periodTo: '2026-11-30', observations: 'Sin hallazgos críticos.', conclusion: 'Registro conforme.', consentAccepted: true, password: 'secreto' };

  it('requires period, observations, conclusion, consent and password', () => {
    expect(validateAuditReviewInput(raw, '2026-12-15').periodTo).toBe('2026-11-30');
    expect(() => validateAuditReviewInput({ ...raw, consentAccepted: false }, '2026-12-15')).toThrow(/aceptar/);
    expect(() => validateAuditReviewInput({ ...raw, password: '' }, '2026-12-15')).toThrow(/contraseña/);
    expect(() => validateAuditReviewInput({ ...raw, conclusion: '' }, '2026-12-15')).toThrow(/conclusión/);
    expect(() => validateAuditReviewInput({ ...raw, periodTo: '2026-10-01' }, '2026-12-15')).toThrow(/anterior/);
    expect(() => validateAuditReviewInput({ ...raw, periodTo: '2026-12-20' }, '2026-12-15')).toThrow(/futura/);
  });

  it('the signature hash changes if any field changes and never includes the password', () => {
    const record: SgcAuditReviewRecord = {
      idCompany: 3,
      periodFrom: '2026-11-01',
      periodTo: '2026-11-30',
      reviewerEmail: 'ana@olp.com',
      reviewerName: 'Ana',
      observations: 'Sin hallazgos críticos.',
      conclusion: 'Registro conforme.',
      eventsCount: 2,
      eventsSha256: auditEventsSha256([{ id: '1', at: 'a', actor: null, action: 'x' }]),
      consentVersion: 'v1',
      reviewedAt: '2026-12-15T15:00:00.000Z',
    };
    const h = auditReviewSignatureHash(record);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(auditReviewSignatureHash({ ...record })).toBe(h);
    expect(auditReviewSignatureHash({ ...record, conclusion: 'Otra' })).not.toBe(h);
    expect(auditEventsSha256([])).not.toBe(record.eventsSha256);
  });
});
