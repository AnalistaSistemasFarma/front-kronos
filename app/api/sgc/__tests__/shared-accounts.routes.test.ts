import { beforeEach, describe, expect, it, vi } from 'vitest';

// [COD-09][URS-ACC-01] Shared (non-personal) accounts only consult the SGC: the
// common context of /api/sgc/** rejects every write with 403, and only Quality
// manages the list.

const m = vi.hoisted(() => {
  const names = ['getServerSession', 'getSgcAccessForUser', 'getAccessSubject', 'listSharedAccounts', 'addSharedAccount', 'deactivateSharedAccount', 'listCargoMembers', 'addCargoMember'] as const;
  return Object.fromEntries(names.map((n) => [n, vi.fn()])) as Record<(typeof names)[number], ReturnType<typeof vi.fn>>;
});

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/prisma', () => ({ prisma: {} }));
vi.mock('../../../../lib/sgc/access', () => ({ getSgcAccessForUser: m.getSgcAccessForUser }));
vi.mock('../../../../lib/sgc/db/documents', () => ({ getAccessSubject: m.getAccessSubject }));
vi.mock('../../../../lib/sgc/db/sharedAccounts', () => ({ listSharedAccounts: m.listSharedAccounts, addSharedAccount: m.addSharedAccount, deactivateSharedAccount: m.deactivateSharedAccount }));
vi.mock('../../../../lib/sgc/db/cargoMembers', () => ({ listCargoMembers: m.listCargoMembers, addCargoMember: m.addCargoMember }));

import { GET as listShared, POST as addShared } from '../shared-accounts/route';
import { POST as deactivateShared } from '../shared-accounts/[id]/deactivate/route';
import { GET as getCargos, POST as postCargo } from '../cargo-members/route';

const OLP = 3;
const quality = { idCompany: OLP, companyName: 'ONELATAMPHARMA', canRead: true, canManage: true, canQuality: true, canAdminFlows: false };
const sharedAccess = { ...quality, canManage: false, canQuality: false, sharedAccount: true };

function asUser(access: object[], email = 'calidad@olp.co') {
  m.getServerSession.mockResolvedValue({ user: { email } });
  m.getSgcAccessForUser.mockResolvedValue(access);
  m.getAccessSubject.mockResolvedValue({ email, departmentIds: [] });
}
const post = (url: string, body: unknown) => new Request(url, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
});

describe('[COD-09][URS-ACC-01] /api/sgc · shared accounts are read-only', () => {
  it('any write by a shared account gets 403 with the Spanish message, before the route logic runs', async () => {
    asUser([sharedAccess]);
    const res = await postCargo(post('http://x/api/sgc/cargo-members', { company: OLP, idCargo: 1, email: 'a@olp.co', reason: 'Prueba de escritura' }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Las cuentas compartidas solo pueden consultar el SGC.' });
    expect(m.addCargoMember).not.toHaveBeenCalled();
  });

  it('a shared account can still read', async () => {
    asUser([sharedAccess]);
    m.listCargoMembers.mockResolvedValue({ cargos: [], members: [] });
    const res = await getCargos(new Request(`http://x/api/sgc/cargo-members?company=${OLP}`));
    expect(res.status).toBe(200);
  });

  it('only Quality lists, adds and deactivates shared accounts', async () => {
    asUser([quality], 'quality@olp.co');
    m.listSharedAccounts.mockResolvedValue([]);
    m.addSharedAccount.mockResolvedValue({ id: 7 });
    m.deactivateSharedAccount.mockResolvedValue({ ok: true });
    expect((await listShared(new Request(`http://x/api/sgc/shared-accounts?company=${OLP}`))).status).toBe(200);
    expect((await addShared(post('http://x/api/sgc/shared-accounts', { company: OLP, email: 'calidad@olp.co', reason: 'Buzón genérico' }))).status).toBe(201);
    expect((await deactivateShared(post('http://x/api/sgc/shared-accounts/7/deactivate', { company: OLP, reason: 'Ya no es compartida' }), params({ id: '7' }))).status).toBe(200);

    asUser([{ ...quality, canQuality: false }], 'gestor@olp.co');
    expect((await listShared(new Request(`http://x/api/sgc/shared-accounts?company=${OLP}`))).status).toBe(403);
    expect((await addShared(post('http://x/api/sgc/shared-accounts', { company: OLP, email: 'calidad@olp.co', reason: 'Buzón genérico' }))).status).toBe(403);
    expect(m.addSharedAccount).toHaveBeenCalledTimes(1);
  });
});
