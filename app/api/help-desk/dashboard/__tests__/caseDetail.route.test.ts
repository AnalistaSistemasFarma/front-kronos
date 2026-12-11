import { beforeEach, describe, expect, it, vi } from 'vitest';

// Dashboard Helpdesk, single case detail (2026-12-10): session, subprocess access and DB are mocked.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  canViewHelpdeskDashboard: vi.fn(),
  loadHelpdeskCaseById: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../../lib/help-desk/dashboard/access', () => ({
  canViewHelpdeskDashboard: m.canViewHelpdeskDashboard,
}));
vi.mock('../../../../../lib/help-desk/dashboard/db', () => ({
  loadHelpdeskCaseById: m.loadHelpdeskCaseById,
}));

import { GET } from '../cases/[id]/route';

const EMAIL = 'cristian.baldion@gsslatam.com';
const req = new Request('http://x/api/help-desk/dashboard/cases/1');
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.getServerSession.mockResolvedValue({ user: { email: EMAIL } });
  m.canViewHelpdeskDashboard.mockResolvedValue(true);
});

describe('GET /api/help-desk/dashboard/cases/[id]', () => {
  it('401 / 403 / 400 without touching the database', async () => {
    m.getServerSession.mockResolvedValue(null);
    expect((await GET(req, params('5'))).status).toBe(401);
    m.getServerSession.mockResolvedValue({ user: { email: EMAIL } });
    m.canViewHelpdeskDashboard.mockResolvedValue(false);
    expect((await GET(req, params('5'))).status).toBe(403);
    m.canViewHelpdeskDashboard.mockResolvedValue(true);
    expect((await GET(req, params('abc'))).status).toBe(400);
    expect((await GET(req, params('-3'))).status).toBe(400);
    expect(m.loadHelpdeskCaseById).not.toHaveBeenCalled();
  });

  it('404 when the case does not exist, 200 with the long texts when it does', async () => {
    m.loadHelpdeskCaseById.mockResolvedValue(null);
    expect((await GET(req, params('99'))).status).toBe(404);

    m.loadHelpdeskCaseById.mockResolvedValue({
      id: 5,
      subject: 'Impresora',
      description: ' No imprime ',
      resolution: 'Se cambió el tóner',
      priority: null,
      place: 'Planta',
      requesterEmail: 'persona@gsslatam.com',
      createdAt: new Date('2026-01-10T00:00:00Z'),
      endDate: new Date('2026-01-12T00:00:00Z'),
      statusId: 2,
      status: 'Resuelto',
      caseType: 'Incidente',
      companyId: 1,
      company: 'FARMALOGICA S.A.',
      department: 'PRODUCCIÓN',
      technician: 'Rafael Solarte',
      category: 'Hardware\r\n',
      subcategory: 'Impresoras',
      activity: 'Tóner',
    });
    const res = await GET(req, params('5'));
    expect(res.status).toBe(200);
    expect(m.loadHelpdeskCaseById).toHaveBeenCalledWith(5);
    const body = await res.json();
    expect(body).toMatchObject({
      id: 5,
      description: 'No imprime',
      resolution: 'Se cambió el tóner',
      priority: 'Sin asignar',
      place: 'Planta',
      statusGroup: 'resolved',
      category: 'Hardware',
      resolutionDays: 2,
    });
  });

  it('500 with a generic message when the query fails', async () => {
    m.loadHelpdeskCaseById.mockRejectedValue(new Error('db down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await GET(req, params('5'))).status).toBe(500);
  });
});
