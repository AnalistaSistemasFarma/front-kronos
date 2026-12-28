import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ access: vi.fn(), retired: vi.fn(), find: vi.fn(), create: vi.fn() }));
vi.mock('../../../../lib/chat/access', () => ({ getChatAgentAccess: h.access, isRetiredAgentFor: h.retired }));
vi.mock('../../../../lib/chat/forward-to-agent', () => ({ findDirectConversation: h.find, findOrCreateDirectConversation: h.create }));
vi.mock('../../../../lib/chat/conversations', () => ({ getConversationPayload: async (id: number) => ({ id }), listUserConversations: vi.fn() }));
vi.mock('../../../../lib/chat/http', () => ({
  resolveSessionUser: async () => ({ id: 'u1', email: 'ana@gsslatam.com' }),
  readJsonBody: (r: Request) => r.json(),
  jsonNoStore: (data: unknown, init?: ResponseInit) => Response.json(data, init),
  badRequest: vi.fn(), unauthorized: vi.fn(),
  serverError: () => Response.json({}, { status: 500 }),
}));

import { POST } from './route';

const open = () => POST(new Request('http://x/api/chat/conversations', { method: 'POST', body: JSON.stringify({ idAgent: 2 }) }) as never);

describe('POST /api/chat/conversations with a retired agent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.access.mockResolvedValue(null);
  });

  it('opens the old thread and creates nothing', async () => {
    h.retired.mockResolvedValue(true);
    h.find.mockResolvedValue({ id: 20 });
    const res = await open();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ conversation: { id: 20 }, created: false });
    expect(h.create).not.toHaveBeenCalled();
  });

  it('without an old thread it refuses', async () => {
    h.retired.mockResolvedValue(true);
    h.find.mockResolvedValue(null);
    expect((await open()).status).toBe(403);
    expect(h.create).not.toHaveBeenCalled();
  });

  it('without the permission it does not even look for a thread', async () => {
    h.retired.mockResolvedValue(false);
    expect((await open()).status).toBe(403);
    expect(h.find).not.toHaveBeenCalled();
  });
});
