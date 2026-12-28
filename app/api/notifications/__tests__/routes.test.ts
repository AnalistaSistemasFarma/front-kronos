import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ email: 'a@example.com' as string | null, rows: [] as unknown[], calls: [] as { sql: string; inputs: Record<string, unknown> }[] }));
const pool = {
  request() {
    const inputs: Record<string, unknown> = {};
    const request = {
      input(name: string, _type: unknown, value: unknown) {
        inputs[name] = value;
        return request;
      },
      query(sql: string) {
        m.calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), inputs });
        return Promise.resolve({ recordset: m.rows });
      },
    };
    return request;
  },
};
vi.mock('next-auth', () => ({ getServerSession: () => Promise.resolve(m.email ? { user: { email: m.email } } : null) }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/mssqlPool', () => ({ sql: { Int: 'Int', NVarChar: () => 'NVarChar' }, getPool: () => Promise.resolve(pool), withMssqlPool: (run: (p: typeof pool) => unknown) => run(pool) }));
vi.mock('../../../../lib/help-desk/technicians', () => ({ isHelpDeskTechnician: () => Promise.resolve(false) }));
vi.mock('../../../../lib/notificationEvents.js', () => ({
  TICKET_NEW_TITLE: 'x',
  cleanupDeprecatedNewTicketNotifications: () => Promise.resolve(0),
  cleanupObsoleteTicketNotifications: () => Promise.resolve(0),
  filterNotificationsForUser: (rows: unknown[]) => rows,
}));

import { GET } from '../route.js';
import { PATCH } from '../read/route.js';

const patch = (body: unknown) => PATCH(new Request('http://local/api/notifications/read', { method: 'PATCH', body: JSON.stringify(body) }));

describe('bell routes', () => {
  beforeEach(() => {
    Object.assign(m, { email: 'a@example.com', rows: [], calls: [] });
  });

  it('marks every notice of a row in one query, only the ones of the person', async () => {
    expect((await patch({ ids: [19, 15, 'x; DROP', -1, 2.5] })).status).toBe(200);
    expect(m.calls).toHaveLength(1);
    expect(m.calls[0].sql).toContain('WHERE id IN (@id0, @id1) AND LOWER(LTRIM(RTRIM(email))) = @email');
    expect(m.calls[0].inputs).toEqual({ email: 'a@example.com', id0: 19, id1: 15 });
  });

  it('«Marcar todas» stops at the newest notice that was on screen', async () => {
    await patch({ all: true, upTo: 20 });
    expect(m.calls[0].inputs.upTo).toBe(20);
    await patch({ all: true });
    expect(m.calls[1].inputs.upTo).toBeNull();
  });

  it('keeps the single id, and rejects an empty body and no session', async () => {
    expect((await patch({ id: 7 })).status).toBe(200);
    expect(m.calls[0].inputs.id).toBe(7);
    expect((await patch({ ids: [] })).status).toBe(400);
    m.email = null;
    expect((await patch({ ids: [1] })).status).toBe(401);
  });

  it('says that there are more than 50 instead of counting them', async () => {
    m.rows = Array.from({ length: 51 }, (_, i) => ({ id: i + 1, read_at: null }));
    const more = await (await GET(new Request('http://local/api/notifications'))).json();
    expect([more.notifications.length, more.unreadCount, more.hasMore]).toEqual([50, 50, true]);
    m.rows = m.rows.slice(0, 50);
    expect((await (await GET(new Request('http://local/api/notifications'))).json()).hasMore).toBe(false);
  });
});
