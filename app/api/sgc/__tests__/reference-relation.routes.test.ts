import { beforeEach, describe, expect, it, vi } from 'vitest';

// POST /api/sgc/relations with a "referencia" relation (2026-12-14), with the
// session and the database mocked. The rules are covered in
// lib/sgc/__tests__/reference-relation.test.ts.

const m = vi.hoisted(() => {
  const names = ['getServerSession', 'getSgcAccessForUser', 'getAccessSubject', 'addDocumentRelation', 'getRelationGraph'] as const;
  return Object.fromEntries(names.map((n) => [n, vi.fn()])) as Record<(typeof names)[number], ReturnType<typeof vi.fn>>;
});

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/prisma', () => ({ prisma: { tag: 'prisma' } }));
vi.mock('@/lib/prisma', () => ({ prisma: { tag: 'prisma' } }));
vi.mock('../../../../lib/sgc/access', () => ({ getSgcAccessForUser: m.getSgcAccessForUser }));
vi.mock('../../../../lib/sgc/db/documents', () => ({ getAccessSubject: m.getAccessSubject }));
vi.mock('@/lib/sgc/db/relations', () => ({ addDocumentRelation: m.addDocumentRelation, getRelationGraph: m.getRelationGraph }));

import { SgcError } from '../../../../lib/sgc/errors';
import * as relations from '../relations/route';

const OLP = 3;
const reader = { idCompany: OLP, companyName: 'ONELATAMPHARMA', canRead: true, canManage: false, canQuality: false, canAdminFlows: false };
const quality = { ...reader, canQuality: true };
const EMAIL = 'qa.sgc@gsslatam.com';
const ACTOR = { email: EMAIL, ip: '10.0.0.7', userAgent: 'vitest' };
const H = { 'x-forwarded-for': '10.0.0.7:4444', 'user-agent': 'vitest' };
const post = (body: unknown) => new Request('http://x/', { method: 'POST', body: JSON.stringify(body), headers: { ...H, 'content-type': 'application/json' } });

function asUser(access: object[]) {
  m.getServerSession.mockResolvedValue({ user: { email: EMAIL } });
  m.getSgcAccessForUser.mockResolvedValue(access);
  m.getAccessSubject.mockResolvedValue({ email: EMAIL, departmentIds: [] });
}

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
});

describe('Route POST /api/sgc/relations · reference', () => {
  it('without a session responds 401 and does not touch the database', async () => {
    m.getServerSession.mockResolvedValue(null);
    expect((await relations.POST(post({ idSource: 1, idTarget: 2, type: 'referencia', reason: 'Both procedures cite each other' }))).status).toBe(401);
    expect(m.addDocumentRelation).not.toHaveBeenCalled();
  });

  it('creates the reference with the session access and actor', async () => {
    asUser([quality]);
    m.addDocumentRelation.mockResolvedValue({ id_document_relation: 9, relation_type: 'referencia' });
    const body = { idSource: 1, idTarget: 2, type: 'referencia', reason: 'Both procedures cite each other' };
    const res = await relations.POST(post(body));
    expect(res.status).toBe(201);
    expect(m.addDocumentRelation).toHaveBeenCalledWith({ tag: 'prisma' }, [quality], { ...body, targetCode: undefined, note: undefined }, ACTOR);
  });

  it('business rule errors keep their status and message (forbidden parent suggests Referencia, duplicate 409, no Quality 403)', async () => {
    asUser([quality]);
    m.addDocumentRelation.mockRejectedValueOnce(new SgcError('OLP-GC-09-PR es un documento padre (tipo PR): el documento padre no tiene padre. Si los documentos solo se citan entre sí, relaciónelos como Referencia.', 409));
    const forbidden = await relations.POST(post({ idSource: 1, idTarget: 2, type: 'procedimiento_padre', reason: 'x'.repeat(12) }));
    expect(forbidden.status).toBe(409);
    expect((await forbidden.json()).error).toMatch(/relaciónelos como Referencia/);
    m.addDocumentRelation.mockRejectedValueOnce(new SgcError('La referencia entre A y B ya existe.', 409));
    expect((await relations.POST(post({ idSource: 1, idTarget: 2, type: 'referencia', reason: 'x'.repeat(12) }))).status).toBe(409);
    asUser([reader]);
    m.addDocumentRelation.mockRejectedValueOnce(new SgcError('Solo Aseguramiento de Calidad registra relaciones entre documentos.', 403));
    expect((await relations.POST(post({ idSource: 1, idTarget: 2, type: 'referencia', reason: 'x'.repeat(12) }))).status).toBe(403);
  });
});
