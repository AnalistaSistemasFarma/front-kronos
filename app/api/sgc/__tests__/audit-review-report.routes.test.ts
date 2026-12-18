import { beforeEach, describe, expect, it, vi } from 'vitest';

// GET /api/sgc/audit-trail/reviews/<id>/report (PDF report of a signed audit
// trail review) with the session and the database mocked. The data layer is
// tested against SQL Server in tests/integration/sgc/company-audit.integration.test.ts.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getSgcAccessForUser: vi.fn(),
  getAccessSubject: vi.fn(),
  buildAuditReviewReport: vi.fn(),
  findUser: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/prisma', () => ({ prisma: { tag: 'prisma', user: { findFirst: m.findUser } } }));
vi.mock('../../../../lib/sgc/access', () => ({ getSgcAccessForUser: m.getSgcAccessForUser }));
vi.mock('../../../../lib/sgc/db/documents', () => ({ getAccessSubject: m.getAccessSubject }));
vi.mock('../../../../lib/sgc/db/companyAudit', () => ({ buildAuditReviewReport: m.buildAuditReviewReport }));
vi.mock('../../../../lib/sgc/pdf/render', () => ({ htmlToPdf: 'chromium-renderer' }));

import { SgcError } from '../../../../lib/sgc/errors';
import { GET } from '../audit-trail/reviews/[id]/report/route';

const OLP = 3;
const reader = { idCompany: OLP, companyName: 'ONELATAMPHARMA', canRead: true, canManage: false, canQuality: false, canAdminFlows: false };
const quality = { ...reader, canQuality: true };
const EMAIL = 'calidad@onelatampharma.com';
const H = { 'x-forwarded-for': '10.0.0.9', 'user-agent': 'vitest' };
const get = (q: string) => new Request(`http://x/api${q}`, { headers: H });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

function asUser(access: object[], role = 'user') {
  m.getServerSession.mockResolvedValue({ user: { email: EMAIL } });
  m.getSgcAccessForUser.mockResolvedValue(access);
  m.getAccessSubject.mockResolvedValue({ email: EMAIL, departmentIds: [] });
  m.findUser.mockResolvedValue({ role });
}

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
});

describe('GET /api/sgc/audit-trail/reviews/<id>/report', () => {
  it('without a session answers 401 and builds nothing', async () => {
    m.getServerSession.mockResolvedValue(null);
    expect((await GET(get('?company=3'), params('1'))).status).toBe(401);
    expect(m.buildAuditReviewReport).not.toHaveBeenCalled();
  });

  it('requires the company and a valid review id', async () => {
    asUser([quality]);
    expect((await GET(get(''), params('1'))).status).toBe(400);
    const bad = await GET(get('?company=3'), params('abc'));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'Revisión inválida' });
    expect(m.buildAuditReviewReport).not.toHaveBeenCalled();
  });

  it('same permission as the audit screen: a reader who is not a platform admin gets 403', async () => {
    asUser([reader]);
    const res = await GET(get('?company=3'), params('1'));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain('Aseguramiento de Calidad');
    expect(m.buildAuditReviewReport).not.toHaveBeenCalled();
  });

  it('Quality downloads the PDF as an attachment, not cached, with the actor origin', async () => {
    asUser([quality]);
    m.buildAuditReviewReport.mockResolvedValue({ bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]), fileName: 'acta-revision-auditoria-1-2026-12-17-1005.pdf' });
    const res = await GET(get('?company=3'), params('1'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''acta-revision-auditoria-1-2026-12-17-1005.pdf");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([0x25, 0x50, 0x44, 0x46]));
    expect(m.buildAuditReviewReport).toHaveBeenCalledWith(expect.objectContaining({ tag: 'prisma' }), 'chromium-renderer', OLP, 1, { email: EMAIL, ip: '10.0.0.9', userAgent: 'vitest' });
  });

  it('a platform admin with SGC read access may download; a missing review answers 404 with its message', async () => {
    asUser([reader], 'admin');
    m.buildAuditReviewReport.mockRejectedValue(new SgcError('Revisión no encontrada en esta empresa.', 404));
    const res = await GET(get('?company=3'), params('99'));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Revisión no encontrada en esta empresa.' });
  });
});
