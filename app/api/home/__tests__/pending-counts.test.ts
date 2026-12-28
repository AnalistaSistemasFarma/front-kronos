import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { resolveSessionUser, query, input } = vi.hoisted(() => ({
  resolveSessionUser: vi.fn(),
  query: vi.fn(),
  input: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('../../../../lib/chat/http', () => ({
  resolveSessionUser,
  jsonNoStore: (data: unknown) => Response.json(data),
  unauthorized: () => Response.json({}, { status: 401 }),
  serverError: () => Response.json({}, { status: 500 }),
}));
vi.mock('../../../../lib/mssqlPool', () => ({
  sql: { NVarChar: 'NVarChar' },
  withMssqlPool: (fn: (pool: unknown) => unknown) => {
    const request = { input: (...args: unknown[]) => (input(...args), request), query };
    return fn({ request: () => request });
  },
}));

import { GET } from '../pending-counts/route';
import { forgetPendingCounts } from '../../../../lib/home/pendingCountsCache';
import { AUTHORIZATION_SCOPE_SETUP_SQL } from '../../../../lib/requests-general/authorizationVisibility';

describe('GET /api/home/pending-counts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    forgetPendingCounts('me', 'other');
    query.mockResolvedValue({ recordsets: [[{ n: 3 }], [{ n: 5 }]] });
  });

  it('needs a session and then does not touch the database', async () => {
    resolveSessionUser.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it('counts for the person in session, once for repeated visits', async () => {
    resolveSessionUser.mockResolvedValue({ id: 'me' });
    expect(await (await GET()).json()).toEqual({ authorizations: 3, tasks: 5 });
    await GET();
    expect(query).toHaveBeenCalledTimes(1);
    expect(input).toHaveBeenCalledWith('idUser', 'NVarChar', 'me');
    resolveSessionUser.mockResolvedValue({ id: 'other' });
    await GET();
    expect(input).toHaveBeenLastCalledWith('idUser', 'NVarChar', 'other');
  });

  it('answers 500 without inventing a zero, and asks again later', async () => {
    resolveSessionUser.mockResolvedValue({ id: 'me' });
    query.mockRejectedValueOnce(new Error('db'));
    expect((await GET()).status).toBe(500);
    expect((await GET()).status).toBe(200);
  });

  it('uses the visibility rule of the list, with the same source of companies and types', () => {
    const flat = (text: string) => text.replace(/\s+/g, ' ');
    const list = flat(readFileSync('app/api/authorization/authorization-activities/route.js', 'utf8'));
    const setup = flat(AUTHORIZATION_SCOPE_SETUP_SQL);
    const companies = 'cu.id_company FROM company_user cu INNER JOIN subprocess_user_company suc ON suc.id_company_user = cu.id_company_user WHERE cu.id_user = @idUser';
    const types = 'ut.type_authorization FROM user_types_authorization ut WHERE ut.id_user = @idUser';
    for (const source of [companies, types]) {
      expect(list).toContain(source);
      expect(setup).toContain(source);
    }
    expect(list).toContain('authorizationVisibilitySql(');
  });
});
