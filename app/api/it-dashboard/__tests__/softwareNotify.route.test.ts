import { beforeEach, describe, expect, it, vi } from 'vitest';

// Dashboard TI calendar «Notificar» (2026-11-30): session, access and mail are mocked.

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  canViewItDashboard: vi.fn(),
  sendManualExpiryNotice: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/it-dashboard/access', () => ({ canViewItDashboard: m.canViewItDashboard }));
vi.mock('../../../../lib/it-dashboard/softwareExpiryJob', () => ({ sendManualExpiryNotice: m.sendManualExpiryNotice }));

import { POST } from '../software/notify/route';

const EMAIL = 'cristian.baldion@gsslatam.com';
const post = (body: unknown) => new Request('http://x/api/it-dashboard/software/notify', { method: 'POST', body: JSON.stringify(body) });

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.getServerSession.mockResolvedValue({ user: { email: EMAIL } });
  m.canViewItDashboard.mockResolvedValue(true);
  m.sendManualExpiryNotice.mockResolvedValue({ sent: 2, failed: 0, items: 1 });
});

describe('POST /api/it-dashboard/software/notify', () => {
  it('guards and validation', async () => {
    m.canViewItDashboard.mockResolvedValueOnce(false);
    expect((await POST(post({ ids: [1], recipients: 'a@b.co' }))).status).toBe(403);
    expect((await POST(post({ ids: [], recipients: 'a@b.co' }))).status).toBe(400);
    expect((await POST(post({ ids: [1], recipients: '' }))).status).toBe(400);
    expect((await POST(post({ ids: [1], recipients: 'a@b.co, nope' }))).status).toBe(400);
    expect(m.sendManualExpiryNotice).not.toHaveBeenCalled();
  });

  it('sends to comma separated recipients', async () => {
    const res = await POST(post({ ids: [5, '5', 7], recipients: 'TI@gsslatam.com, cristian.baldion@gsslatam.com' }));
    expect(res.status).toBe(200);
    expect(m.sendManualExpiryNotice).toHaveBeenCalledWith([5, 7], ['ti@gsslatam.com', 'cristian.baldion@gsslatam.com'], EMAIL);
    expect((await res.json()).sent).toBe(2);
  });

  it('404 when nothing found, 502 when no e-mail went out', async () => {
    m.sendManualExpiryNotice.mockResolvedValueOnce({ sent: 0, failed: 0, items: 0 });
    expect((await POST(post({ ids: [9], recipients: 'a@b.co' }))).status).toBe(404);
    m.sendManualExpiryNotice.mockResolvedValueOnce({ sent: 0, failed: 1, items: 1 });
    expect((await POST(post({ ids: [9], recipients: 'a@b.co' }))).status).toBe(502);
  });
});
