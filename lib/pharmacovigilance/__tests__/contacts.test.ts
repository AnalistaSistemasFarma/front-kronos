import { describe, expect, it, vi } from 'vitest';
import { loadCompanyContact, loadCompanyContacts } from '../contacts';

function poolWith(queryImpl: (sqlText: string) => Promise<{ recordset: unknown[] }>) {
  const request = {
    input: vi.fn().mockReturnThis(),
    query: vi.fn(async (sqlText: string) => queryImpl(sqlText)),
  };
  return { request: () => request, _request: request };
}

describe('loadCompanyContact', () => {
  it('returns null for a bad company id without touching the database', async () => {
    const pool = poolWith(async () => ({ recordset: [] }));
    expect(await loadCompanyContact(pool as never, 0)).toBeNull();
    expect(pool._request.query).not.toHaveBeenCalled();
  });

  it('maps the contact row', async () => {
    const pool = poolWith(async () => ({
      recordset: [{ id_company: 2, id_user: 'u1', name: 'Allison Gabriela Parra', email: 'gabriela.parra@ryanlab.com' }],
    }));
    expect(await loadCompanyContact(pool as never, 2)).toEqual({
      companyId: 2,
      userId: 'u1',
      name: 'Allison Gabriela Parra',
      email: 'gabriela.parra@ryanlab.com',
    });
  });

  it('returns null when the table is not installed yet', async () => {
    const pool = poolWith(async () => {
      const err = Object.assign(new Error('Invalid object'), { number: 208 });
      throw err;
    });
    expect(await loadCompanyContact(pool as never, 2)).toBeNull();
  });
});

describe('loadCompanyContacts', () => {
  it('indexes contacts by company id', async () => {
    const pool = poolWith(async () => ({
      recordset: [
        { id_company: 1, id_user: 'd', name: 'Diana Patricia Lozano', email: 'diana.lozano@gsslatam.com' },
        { id_company: 3, id_user: 'q', name: 'Daniel Quiroga', email: 'daniel.quiroga@gsslatam.com' },
      ],
    }));
    const { available, byCompany } = await loadCompanyContacts(pool as never, [1, 3, 3]);
    expect(available).toBe(true);
    expect(byCompany.get(1)?.name).toBe('Diana Patricia Lozano');
    expect(byCompany.get(3)?.email).toBe('daniel.quiroga@gsslatam.com');
  });
});
