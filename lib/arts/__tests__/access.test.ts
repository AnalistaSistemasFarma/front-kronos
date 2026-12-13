import { beforeEach, describe, expect, it, vi } from 'vitest';

// Arts traceability access (hotfix after PR #1416): subprocess grant per company.

const m = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock('../../prisma', () => ({ prisma: { subprocessUserCompany: { findMany: m.findMany } } }));

import {
  ARTS_TRACEABILITY_URL_VARIANTS,
  bindCompanyFilter,
  companyFilterSql,
  getArtsTraceabilityCompanyIds,
} from '../access';

beforeEach(() => m.findMany.mockReset());

describe('getArtsTraceabilityCompanyIds', () => {
  it('returns no companies for an empty email without touching the database', async () => {
    expect(await getArtsTraceabilityCompanyIds('  ')).toEqual([]);
    expect(m.findMany).not.toHaveBeenCalled();
  });

  it('filters by the subprocess URL (with and without slash) and the user email', async () => {
    m.findMany.mockResolvedValue([]);
    await getArtsTraceabilityCompanyIds(' ana@gsslatam.com ');
    const where = m.findMany.mock.calls[0][0].where;
    expect(where.companyUser).toEqual({ user: { email: 'ana@gsslatam.com' } });
    expect(where.subprocess.subprocess_url.in).toEqual(ARTS_TRACEABILITY_URL_VARIANTS);
    expect(ARTS_TRACEABILITY_URL_VARIANTS).toEqual(['/process/arts/trazability', 'process/arts/trazability']);
  });

  it('returns unique, valid company ids', async () => {
    m.findMany.mockResolvedValue([
      { companyUser: { id_company: 3 } },
      { companyUser: { id_company: 1 } },
      { companyUser: { id_company: 3 } },
      { companyUser: { id_company: null } },
    ]);
    expect(await getArtsTraceabilityCompanyIds('ana@gsslatam.com')).toEqual([1, 3]);
  });
});

describe('company filter', () => {
  it('builds one parameter per company and binds the values', () => {
    expect(companyFilterSql('rg.id_company', [1, 3])).toBe(' AND rg.id_company IN (@artsCompany0, @artsCompany1)');
    const input = vi.fn();
    bindCompanyFilter({ input }, 'INT', [1, 3]);
    expect(input.mock.calls).toEqual([
      ['artsCompany0', 'INT', 1],
      ['artsCompany1', 'INT', 3],
    ]);
  });

  it('refuses an empty company list', () => {
    expect(() => companyFilterSql('rg.id_company', [])).toThrow();
  });
});
