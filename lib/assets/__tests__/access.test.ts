import { beforeEach, describe, expect, it, vi } from 'vitest';

// Assets module access (API phase 2 after PR #1428): subprocess grants.

const m = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock('../../prisma', () => ({ prisma: { subprocessUserCompany: { findMany: m.findMany } } }));

import { ASSETS_URL_VARIANTS, NO_ASSETS_ACCESS, PAYMENTS_SCHEDULING_URL_VARIANTS, getAssetsAccess } from '../access';

const row = (id_subprocess: number, subprocess_url: string | null) => ({ id_subprocess, subprocess: { subprocess_url } });

beforeEach(() => m.findMany.mockReset());

describe('getAssetsAccess', () => {
  it('no access for an empty email, without touching the database', async () => {
    expect(await getAssetsAccess('  ')).toEqual(NO_ASSETS_ACCESS);
    expect(m.findMany).not.toHaveBeenCalled();
  });

  it('asks only for the technician subprocess and the assets / payment scheduler URLs of the user', async () => {
    m.findMany.mockResolvedValue([]);
    expect(await getAssetsAccess(' ana@gsslatam.com ')).toEqual(NO_ASSETS_ACCESS);
    const where = m.findMany.mock.calls[0][0].where;
    expect(where.companyUser).toEqual({ user: { email: 'ana@gsslatam.com' } });
    expect(where.OR[0]).toEqual({ id_subprocess: 1 });
    expect(where.OR[1].subprocess.subprocess_url.in).toEqual([...ASSETS_URL_VARIANTS, ...PAYMENTS_SCHEDULING_URL_VARIANTS]);
    expect(ASSETS_URL_VARIANTS).toEqual(['/process/help-desk/assets', 'process/help-desk/assets']);
  });

  it('Activos subprocess: read and write', async () => {
    m.findMany.mockResolvedValue([row(67, 'process/help-desk/assets')]);
    expect(await getAssetsAccess('ana@gsslatam.com')).toEqual({ canRead: true, canWrite: true, canListCompanies: true });
  });

  it('help-desk technician: read only', async () => {
    m.findMany.mockResolvedValue([row(1, '/process/help-desk/create-ticket')]);
    expect(await getAssetsAccess('ana@gsslatam.com')).toEqual({ canRead: true, canWrite: false, canListCompanies: true });
  });

  it('payment scheduler: company list only', async () => {
    m.findMany.mockResolvedValue([row(87, '/process/working-capital/payments-scheduling')]);
    expect(await getAssetsAccess('ana@gsslatam.com')).toEqual({ canRead: false, canWrite: false, canListCompanies: true });
  });
});
