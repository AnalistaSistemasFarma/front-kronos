import { beforeEach, describe, expect, it, vi } from 'vitest';

// Pharmacovigilance module access: subprocess grant per company and SQL filters.

const m = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock('../../prisma', () => ({ prisma: { subprocessUserCompany: { findMany: m.findMany } } }));
vi.mock('../../mssqlPool', () => ({ sql: { Int: 'INT', NVarChar: () => 'NVARCHAR' } }));

import {
  PHARMACOVIGILANCE_URL,
  bindPharmacovigilanceCompanies,
  canOpenRequestOutsideModule,
  excludePharmacovigilanceRequestSql,
  excludePharmacovigilanceSql,
  getAnyVigilanceCompanyIds,
  getPharmacovigilanceCompanyIds,
  getPharmacovigilanceManageCompanyIds,
  isPharmacovigilanceMarkerSubprocess,
  onlyPharmacovigilanceSql,
  pharmacovigilanceCompanySql,
  urlVariants,
  vigilanceRequestOf,
} from '../access';

beforeEach(() => m.findMany.mockReset());

function fakePool(answers: Record<string, unknown>[][]) {
  const queries: string[] = [];
  const inputs: unknown[][] = [];
  return {
    queries,
    inputs,
    request: () => ({
      input: (...args: unknown[]) => inputs.push(args),
      query: async (text: string) => {
        queries.push(text);
        return { recordset: answers.shift() ?? [] };
      },
    }),
  };
}

describe('getPharmacovigilanceCompanyIds', () => {
  it('returns no companies for an empty email without touching the database', async () => {
    expect(await getPharmacovigilanceCompanyIds('  ')).toEqual([]);
    expect(m.findMany).not.toHaveBeenCalled();
  });

  it('filters by the module URL (with and without slash) and returns unique valid ids', async () => {
    m.findMany.mockResolvedValue([{ companyUser: { id_company: 4 } }, { companyUser: { id_company: 1 } }, { companyUser: { id_company: 4 } }, { companyUser: null }]);
    expect(await getPharmacovigilanceCompanyIds(' ana@gsslatam.com ')).toEqual([1, 4]);
    const where = m.findMany.mock.calls[0][0].where;
    expect(where.companyUser).toEqual({ user: { email: 'ana@gsslatam.com' } });
    expect(where.subprocess.subprocess_url.in).toEqual(urlVariants(PHARMACOVIGILANCE_URL));
  });

  it('manage access needs both subprocesses for the same company', async () => {
    m.findMany.mockResolvedValueOnce([{ companyUser: { id_company: 1 } }]).mockResolvedValueOnce([{ companyUser: { id_company: 1 } }, { companyUser: { id_company: 2 } }]);
    expect(await getPharmacovigilanceManageCompanyIds('ana@gsslatam.com')).toEqual([1]);
  });
});

describe('marker subprocess', () => {
  it('hides only the manage markers (both programs) from the hub', () => {
    expect(isPharmacovigilanceMarkerSubprocess({ subprocess_url: 'process/request-general/pharmacovigilance/manage' })).toBe(true);
    expect(isPharmacovigilanceMarkerSubprocess({ subprocess_url: '/process/request-general/technovigilance/manage' })).toBe(true);
    expect(isPharmacovigilanceMarkerSubprocess({ subprocess_url: PHARMACOVIGILANCE_URL })).toBe(false);
    expect(isPharmacovigilanceMarkerSubprocess({ subprocess_url: '/process/request-general/technovigilance' })).toBe(false);
  });
});

describe('SQL fragments', () => {
  it('excludes both programs from the general views and keeps one program in its inbox', () => {
    expect(excludePharmacovigilanceSql('cr.id')).toContain("pvx.id = cr.id AND pvx.module_key IN ('pharmacovigilance', 'technovigilance')");
    expect(excludePharmacovigilanceRequestSql('rg.id')).toContain("pvp.id_request_general = rg.id AND pvx.module_key IN ('pharmacovigilance', 'technovigilance')");
    expect(onlyPharmacovigilanceSql('pc.id_category_request')).toBe(
      " AND EXISTS (SELECT 1 FROM category_request pvx WHERE pvx.id = pc.id_category_request AND pvx.module_key = 'pharmacovigilance')"
    );
    expect(onlyPharmacovigilanceSql('pc.id_category_request', 'technovigilance')).toContain("pvx.module_key = 'technovigilance'");
    expect(() => onlyPharmacovigilanceSql('pc.id_category_request', 'x' as never)).toThrow();
  });

  it('refuses anything that is not a plain column', () => {
    expect(() => excludePharmacovigilanceSql('cr.id; DROP TABLE x')).toThrow();
    expect(() => excludePharmacovigilanceRequestSql('1=1')).toThrow();
  });

  it('builds one parameter per company and refuses an empty list', () => {
    expect(pharmacovigilanceCompanySql('rg.id_company', [1, 3])).toBe(' AND rg.id_company IN (@pvCompany0, @pvCompany1)');
    expect(() => pharmacovigilanceCompanySql('rg.id_company', [])).toThrow();
    const input = vi.fn();
    bindPharmacovigilanceCompanies({ input }, [1, 3]);
    expect(input.mock.calls).toEqual([
      ['pvCompany0', 'INT', 1],
      ['pvCompany1', 'INT', 3],
    ]);
  });
});

describe('canOpenRequestOutsideModule', () => {
  it('allows requests that are not part of the module without checking permissions', async () => {
    const pool = fakePool([[]]);
    expect(await canOpenRequestOutsideModule(pool, 'ana@gsslatam.com', 10)).toBe(true);
    expect(m.findMany).not.toHaveBeenCalled();
  });

  it('allows a pharmacovigilance request when the user has the subprocess for its company', async () => {
    m.findMany.mockResolvedValue([{ companyUser: { id_company: 1 } }]);
    const pool = fakePool([[{ id_company: 1, module_key: 'pharmacovigilance' }]]);
    expect(await canOpenRequestOutsideModule(pool, 'ana@gsslatam.com', 10)).toBe(true);
    expect(m.findMany.mock.calls[0][0].where.subprocess.subprocess_url.in).toEqual(urlVariants(PHARMACOVIGILANCE_URL));
  });

  it('checks the technovigilance subprocess for a technovigilance request', async () => {
    m.findMany.mockResolvedValue([{ companyUser: { id_company: 1 } }]);
    const pool = fakePool([[{ id_company: 1, module_key: 'technovigilance' }]]);
    expect(await canOpenRequestOutsideModule(pool, 'ana@gsslatam.com', 10)).toBe(true);
    expect(m.findMany.mock.calls[0][0].where.subprocess.subprocess_url.in).toEqual(urlVariants('/process/request-general/technovigilance'));
  });

  it('allows the handler of the request (owner or task assignee)', async () => {
    m.findMany.mockResolvedValue([]);
    const pool = fakePool([[{ id_company: 1, module_key: 'pharmacovigilance' }], [{ ok: 1 }]]);
    expect(await canOpenRequestOutsideModule(pool, 'ana@gsslatam.com', 10)).toBe(true);
  });

  it('denies anyone else, including a subprocess of another company', async () => {
    m.findMany.mockResolvedValue([{ companyUser: { id_company: 2 } }]);
    const pool = fakePool([[{ id_company: 1, module_key: 'pharmacovigilance' }], []]);
    expect(await canOpenRequestOutsideModule(pool, 'ana@gsslatam.com', 10)).toBe(false);
  });
});

describe('vigilanceRequestOf', () => {
  it('returns company and program, and null for requests outside both modules', async () => {
    expect(await vigilanceRequestOf(fakePool([[{ id_company: 3, module_key: 'technovigilance' }]]), 10)).toEqual({ companyId: 3, program: 'technovigilance' });
    expect(await vigilanceRequestOf(fakePool([[{ id_company: 3, module_key: 'other' }]]), 10)).toBeNull();
    expect(await vigilanceRequestOf(fakePool([[]]), 10)).toBeNull();
    expect(await vigilanceRequestOf(fakePool([]), 0)).toBeNull();
  });
});

describe('per program permissions', () => {
  it('uses the technovigilance subprocesses for that program', async () => {
    m.findMany.mockResolvedValue([{ companyUser: { id_company: 3 } }]);
    expect(await getPharmacovigilanceCompanyIds('ana@gsslatam.com', 'technovigilance')).toEqual([3]);
    expect(m.findMany.mock.calls[0][0].where.subprocess.subprocess_url.in).toEqual(urlVariants('/process/request-general/technovigilance'));
  });

  it('joins both programs for routes that serve either inbox', async () => {
    m.findMany.mockResolvedValueOnce([{ companyUser: { id_company: 1 } }]).mockResolvedValueOnce([{ companyUser: { id_company: 3 } }]);
    expect(await getAnyVigilanceCompanyIds('ana@gsslatam.com')).toEqual([1, 3]);
  });
});
