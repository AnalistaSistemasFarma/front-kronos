import { NextRequest } from 'next/server';
import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * An assistant changes ITS OWN image (MCP tool agent_profile_image). Exercised through the real route, the
 * real findManagedAgent and the real image processing; only the database, storage and admin check are faked.
 */

const SECRET = 's'.repeat(40);
const NOW = Date.now();
const ago = (hours: number) => new Date(NOW - hours * 3_600_000);

interface Message {
  id: number;
  id_conversation: number;
  role: string;
  id_user_author: string | null;
  id_agent_author: number | null;
  created_at: Date;
}
interface Attachment {
  id: number;
  id_message: number;
  file_name: string;
  content_type: string | null;
  size_bytes: number | null;
  onedrive_item_id: string | null;
  created_at: Date;
}

const state = vi.hoisted(() => ({
  admins: new Set<string>(),
  owners: new Map<number, string>(),
  users: new Map<string, { id: string; email: string; isActive: boolean; role: string | null }>(),
  conversations: new Map<number, { kind: string; id_agent: number; id_user: string; archived: boolean }>(),
  messages: [] as Message[],
  attachments: [] as Attachment[],
  deliveries: new Set<string>(),
  deleted: new Set<number>(),
  files: new Map<string, Buffer>(),
  photoAt: null as Date | null,
  config: null as unknown,
  agentUpdates: [] as Array<{ where: { id_agent: number }; data: Record<string, unknown> }>,
  drawings: [] as Array<{ id: string; json: string }>,
  audits: [] as Array<Record<string, string>>,
  auditFails: false,
  invalidated: 0,
}));

vi.mock('server-only', () => ({}));
vi.mock('../../chat/http', async () => {
  const { NextResponse } = await import('next/server');
  return {
    jsonNoStore: (data: unknown, init?: { status?: number }) => NextResponse.json(data, init),
    badRequest: (error: string) => NextResponse.json({ error }, { status: 400 }),
    serverError: (context: string, error: unknown) => {
      console.error(context, error);
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    },
  };
});
vi.mock('../../chat/agent-initiated', () => ({
  mcpNotifySecret: () => process.env.CHAT_MCP_NOTIFY_SECRET || null,
  verifyMcpNotifySecret: (given: string | null, secret: string) => given === secret,
}));
vi.mock('../../access-control', () => ({ checkAdminPrivileges: vi.fn(async (email: string) => state.admins.has(email)) }));
vi.mock('../../chat/access', () => ({
  invalidateChatAccessCache: () => {
    state.invalidated += 1;
  },
  getChatAccess: vi.fn(async () => ({ 
    canUseChat: true,
    // Everyone sees both agents: seeing one is not enough to change it.
    agents: [
      { idAgent: 48, code: 'nova', displayName: 'Nova', avatarUrl: null, avatarVersion: null },
      { idAgent: 49, code: 'atlas', displayName: 'Atlas', avatarUrl: null, avatarVersion: null },
    ],
  })),
}));
vi.mock('../../chat/message-edit', () => ({
  deletedMessageIds: vi.fn(async (ids: number[]) => new Set(ids.filter((id) => state.deleted.has(id)))),
}));
vi.mock('../../chat/attachmentStorage', () => ({
  downloadChatAttachment: vi.fn(async (id: string) => {
    const bytes = state.files.get(id);
    return bytes ? { stream: new Response(new Uint8Array(bytes)).body, contentLength: null, status: 200, contentRange: null } : null;
  }),
}));
vi.mock('../../chat/attachments', () => ({ MAX_CHAT_ATTACHMENT_BYTES: 25 * 1024 * 1024 }));
vi.mock('../../mssqlPool', () => {
  let ownerEmail = '';
  const pool = {
    request() {
      const req = {
        input: (name: string, _type: unknown, value: unknown) => {
          if (name === 'owner_email') ownerEmail = String(value);
          return req;
        },
        async query(text: string) {
          if (text.includes('OBJECT_ID')) return { recordset: [{ oid: 1 }] };
          return { recordset: [...state.owners].filter(([, owner]) => owner === ownerEmail).map(([id]) => ({ id_agent: id })) };
        },
      };
      return req;
    },
  };
  return { sql: { NVarChar: () => 'nvarchar', Int: 'int' }, withMssqlPool: async (fn: (p: typeof pool) => unknown) => fn(pool) };
});
vi.mock('../store', () => ({
  AvatarStoreUnavailableError: class extends Error {},
  readAvatarConfigs: vi.fn(async () => new Map()),
  readAvatarConfig: vi.fn(async () => null),
  upsertAvatarConfig: vi.fn(async (_type: string, id: string, json: string) => {
    state.drawings.push({ id, json });
  }),
  deleteAvatarConfig: vi.fn(),
}));
vi.mock('../../prisma', () => {
  const agents = [
    { id_agent: 48, code: 'nova', display_name: 'Nova', id_subprocess: 137, is_active: true, avatar_url: null },
    { id_agent: 49, code: 'atlas', display_name: 'Atlas', id_subprocess: 138, is_active: true, avatar_url: null },
  ];
  return {
    prisma: {
      agent: {
        findFirst: vi.fn(async ({ where }: { where: { code: string } }) => agents.find((a) => a.code === where.code.toLowerCase()) ?? null),
        findMany: vi.fn(async () => agents),
        findUnique: vi.fn(async () => ({ avatar_url: null, avatar_updated_at: state.photoAt })),
        update: vi.fn(async (args: { where: { id_agent: number }; data: Record<string, unknown> }) => {
          state.agentUpdates.push(args);
          return { avatar_url: null };
        }),
      },
      user: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => state.users.get(where.id) ?? null) },
      chatMessage: {
        findUnique: vi.fn(async ({ where }: { where: { id: number } }) => {
          const message = state.messages.find((m) => m.id === where.id);
          return message ? { ...message, conversation: state.conversations.get(message.id_conversation) } : null;
        }),
      },
      chatMessageDelivery: {
        findUnique: vi.fn(async ({ where }: { where: { id_message_id_agent: { id_message: number; id_agent: number } } }) => {
          const key = where.id_message_id_agent;
          return state.deliveries.has(`${key.id_message}:${key.id_agent}`) ? { id_agent: key.id_agent } : null;
        }),
      },
      chatAttachment: {
        // Applies the filters of the real query, so a wrong filter fails here.
        findMany: vi.fn(
          async ({ where }: { where: { file_name?: string; created_at?: { gte: Date }; message: { id_conversation: number; OR: Array<Record<string, unknown>> } } }) =>
            state.attachments
              .filter((a) => {
                const message = state.messages.find((m) => m.id === a.id_message)!;
                return (
                  message.id_conversation === where.message.id_conversation &&
                  where.message.OR.some((rule) => Object.entries(rule).every(([k, v]) => (message as unknown as Record<string, unknown>)[k] === v)) &&
                  (!where.file_name || a.file_name.toLowerCase() === where.file_name.toLowerCase()) &&
                  (!where.created_at || a.created_at >= where.created_at.gte)
                );
              })
              .sort((a, b) => b.id - a.id)
        ),
      },
      subprocessUserCompany: { findMany: vi.fn(async () => []) },
      userAuditLog: {
        create: vi.fn(async ({ data }: { data: Record<string, string> }) => {
          if (state.auditFails) throw new Error('audit down');
          state.audits.push(data);
        }),
      },
    },
  };
});

import { POST } from '../../../app/api/chat/agent/profile-image/route';

const call = async (body: Record<string, unknown>, secret: string | null = SECRET) => {
  const response = await POST(
    new NextRequest('http://localhost/api/chat/agent/profile-image', {
      method: 'POST',
      headers: secret ? { 'x-chat-mcp-secret': secret } : {},
      body: JSON.stringify(body),
    })
  );
  return { status: response.status, body: (await response.json()) as Record<string, string> };
};
const photo = (over: Record<string, unknown> = {}) => call({ agentCode: 'nova', idConversation: 10, idMessage: 100, action: 'photo', ...over });

const message = (id: number, over: Partial<Message> = {}): Message => ({
  id,
  id_conversation: 10,
  role: 'user',
  id_user_author: 'owner',
  id_agent_author: null,
  created_at: ago(0.1),
  ...over,
});
let nextId = 1;
const attach = (id_message: number, file_name: string, bytes: Buffer, over: Partial<Attachment> = {}) => {
  const id = nextId;
  nextId += 1;
  state.files.set(`item-${id}`, bytes);
  state.attachments.push({ id, id_message, file_name, content_type: 'image/png', size_bytes: bytes.byteLength, onedrive_item_id: `item-${id}`, created_at: ago(0.1), ...over });
};
const png = () => sharp({ create: { width: 900, height: 600, channels: 3, background: '#aa3300' } }).png().toBuffer();

beforeEach(async () => {
  process.env.CHAT_MCP_NOTIFY_SECRET = SECRET;
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  state.admins = new Set(['admin@example.com']);
  state.owners = new Map([[48, 'owner@example.com'], [49, 'other@example.com']]);
  state.users = new Map(
    ['owner', 'other', 'admin'].map((id) => [id, { id, email: `${id}@example.com`, isActive: true, role: null }])
  );
  state.conversations = new Map([[10, { kind: 'direct', id_agent: 48, id_user: 'owner', archived: false }]]);
  state.messages = [message(100)];
  state.attachments = [];
  state.deliveries = new Set();
  state.deleted = new Set();
  state.files = new Map();
  state.photoAt = null;
  state.agentUpdates = [];
  state.drawings = [];
  state.audits = [];
  state.auditFails = false;
  state.invalidated = 0;
  attach(100, 'logo.png', await png());
});

const nothingChanged = () => {
  expect(state.agentUpdates).toEqual([]);
  expect(state.drawings).toEqual([]);
  expect(state.audits).toEqual([]);
};

describe('internal endpoint', () => {
  it('does not exist without the secret in the environment, and rejects a wrong one', async () => {
    expect((await call({}, 'wrong')).status).toBe(401);
    expect((await call({}, null)).status).toBe(401);
    delete process.env.CHAT_MCP_NOTIFY_SECRET;
    expect((await photo()).status).toBe(404);
    nothingChanged();
  });

  it('rejects an invalid body', async () => {
    for (const over of [{ action: 'delete' }, { idMessage: '100' }, { agentCode: '' }, { fileName: 5 }, { fileName: 'x'.repeat(5000) }]) {
      expect((await photo(over)).status).toBe(400);
    }
    nothingChanged();
  });
});

describe('photo from the conversation', () => {
  it('the owner asks: the image is saved as 512x512 JPEG in the agent of the key, audited and visible at once', async () => {
    const result = await photo();
    expect(result).toMatchObject({ status: 200, body: { agent: 'nova', message: 'Listo. La foto de perfil ahora es "logo.png".' } });
    expect(state.agentUpdates).toHaveLength(1);
    const [{ where, data }] = state.agentUpdates;
    expect(where).toEqual({ id_agent: 48 });
    const meta = await sharp(data.avatar_blob as Buffer).metadata();
    expect([meta.width, meta.height, data.avatar_mime]).toEqual([512, 512, 'image/jpeg']);
    expect(state.invalidated).toBe(1);
    expect(state.audits).toEqual([
      expect.objectContaining({ user_id: 'owner', performed_by: 'owner@example.com', action: 'AGENT_IMAGE_UPDATE', details: expect.stringContaining('Agent nova: photo') }),
    ]);
  });

  it('takes the image the agent itself sent when it is the newest', async () => {
    state.messages.push(message(101, { role: 'assistant', id_user_author: null, id_agent_author: 48 }));
    attach(101, 'generated.png', await png());
    expect((await photo()).body.message).toContain('generated.png');
  });

  it('never takes an image of another person, another agent, another conversation or a deleted message', async () => {
    state.attachments = [];
    state.messages.push(
      message(101, { id_user_author: 'other' }),
      message(102, { role: 'assistant', id_user_author: null, id_agent_author: 49 }),
      message(103, { id_conversation: 11 }),
      message(104)
    );
    state.deleted.add(104);
    for (const id of [101, 102, 103, 104]) attach(id, 'secret.png', await png());
    expect((await photo()).status).toBe(404);
    expect((await photo({ fileName: 'secret.png' })).status).toBe(404);
    nothingChanged();
  });

  it('an old image needs its name', async () => {
    state.attachments[0].created_at = ago(48);
    expect((await photo()).status).toBe(404);
    expect((await photo({ fileName: 'LOGO.png' })).status).toBe(200);
  });

  it('asks which one when the newest message has several', async () => {
    attach(100, 'second.png', await png());
    const result = await photo();
    expect(result.status).toBe(400);
    expect(result.body.error).toMatch(/second\.png, logo\.png/);
    expect((await photo({ fileName: 'logo.png' })).status).toBe(200);
  });

  it('rejects an SVG renamed to PNG and an unreadable file', async () => {
    state.attachments = [];
    attach(100, 'x.png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'));
    expect(await photo()).toMatchObject({ status: 400, body: { rejected: true } });
    state.files.clear();
    expect((await photo()).status).toBe(502);
    nothingChanged();
  });

  it('stops reading at the size limit even if the declared size is small', async () => {
    state.attachments = [];
    attach(100, 'big.png', Buffer.concat([await png(), Buffer.alloc(26 * 1024 * 1024)]), { size_bytes: 10 });
    const result = await photo();
    expect(result.body.error).toContain('25 MB');
    nothingChanged();
  });

  it('a failed audit row does not hide a change that is already saved', async () => {
    state.auditFails = true;
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await photo()).status).toBe(200);
    expect(log).toHaveBeenCalledWith('[avatar] audit row failed', expect.any(Error));
  });
});

describe('who may ask', () => {
  const asks = (author: string, kind = 'direct') => {
    state.conversations.set(10, { kind, id_agent: 48, id_user: author, archived: false });
    state.messages = [message(100, { id_user_author: author })];
  };

  it('an administrator may; another person is told who can', async () => {
    asks('admin');
    expect((await photo()).status).toBe(200);
    state.agentUpdates = [];
    state.audits = [];
    asks('other');
    const result = await photo();
    expect(result.status).toBe(403);
    expect(result.body.error).toMatch(/administrador, el responsable .* o la persona a la que está asignado/);
    nothingChanged();
  });

  it('group: the author of the message decides, and the message must have reached this agent', async () => {
    state.conversations.set(10, { kind: 'group', id_agent: 48, id_user: 'owner', archived: false });
    expect((await photo()).status).toBe(403);
    state.deliveries.add('100:48');
    expect((await photo()).status).toBe(200);
    state.agentUpdates = [];
    state.audits = [];
    // The owner created the group, but someone else wrote the message.
    state.messages = [message(100, { id_user_author: 'other' })];
    expect((await photo()).status).toBe(403);
    nothingChanged();
  });

  it('project: own thread, or a thread of another agent only when the message was delivered to it', async () => {
    state.conversations.set(10, { kind: 'project', id_agent: 48, id_user: 'other', archived: false });
    expect((await photo()).status).toBe(200);
    state.agentUpdates = [];
    state.audits = [];
    state.conversations.set(10, { kind: 'project', id_agent: 49, id_user: 'other', archived: false });
    expect((await photo()).status).toBe(403);
    nothingChanged();
    state.deliveries.add('100:48');
    expect((await photo()).status).toBe(200);
  });

  it.each([
    ['a chat of another agent', () => state.conversations.set(10, { kind: 'direct', id_agent: 49, id_user: 'owner', archived: false })],
    ['a direct chat of another person', () => state.conversations.set(10, { kind: 'direct', id_agent: 48, id_user: 'other', archived: false })],
    ['a chat between people', () => state.conversations.set(10, { kind: 'people', id_agent: 48, id_user: 'owner', archived: false })],
    ['an archived chat', () => state.conversations.set(10, { kind: 'direct', id_agent: 48, id_user: 'owner', archived: true })],
    ['an old message', () => (state.messages[0].created_at = ago(7))],
    ['a deleted message', () => state.deleted.add(100)],
    ['a message of the agent', () => (state.messages[0] = message(100, { role: 'assistant', id_user_author: null, id_agent_author: 48 }))],
    ['an inactive person', () => (state.users.get('owner')!.isActive = false)],
    ['a supplier', () => (state.users.get('owner')!.role = 'supplier')],
    ['a message of another conversation', () => (state.messages[0].id_conversation = 11)],
  ])('rejects %s', async (_name, change) => {
    change();
    expect(await photo()).toMatchObject({ status: 403, body: { error: 'No se pudo comprobar quién escribió el mensaje.' } });
    nothingChanged();
  });
});

describe('drawing and removal', () => {
  it('saves the chosen figure with the agent name as seed', async () => {
    const result = await photo({ action: 'figure', figure: 'zorro' });
    expect(result.status).toBe(200);
    expect(result.body.message.toLowerCase()).toContain('zorro');
    expect(state.drawings).toHaveLength(1);
    expect(JSON.parse(state.drawings[0].json)).toMatchObject({ head: 'figura:zorro', hair: null, seed: 'Nova' });
    expect(state.audits).toHaveLength(1);
  });

  it('rejects an unknown figure', async () => {
    expect((await photo({ action: 'figure', figure: 'dragon' })).status).toBe(400);
    expect((await photo({ action: 'figure' })).status).toBe(400);
    nothingChanged();
  });

  it('removes the photo, and says so when there is none', async () => {
    expect((await photo({ action: 'remove_photo' })).body.error).toContain('no tiene una foto');
    nothingChanged();
    state.photoAt = ago(1);
    expect((await photo({ action: 'remove_photo' })).status).toBe(200);
    expect(state.agentUpdates[0].data).toMatchObject({ avatar_blob: null, avatar_updated_at: null });
    expect(state.audits[0].details).toContain('photo removed');
  });
});
