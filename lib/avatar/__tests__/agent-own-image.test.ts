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
  delivered_at: Date | null;
  user_agent: string | null;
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
  conversations: new Map<number, { kind: string; id_agent: number; id_user: string; archived: boolean; id_project?: number }>(),
  messages: [] as Message[],
  attachments: [] as Attachment[],
  deliveries: new Set<string>(),
  deleted: new Set<number>(),
  deletedFails: false,
  members: new Set<string>(),
  participants: new Set<string>(),
  shares: [] as Array<{ id_user: string; created_at: Date }>,
  grants: [] as Array<{ id_user: string; created_at: Date }>,
  deleteNotices: new Set<number>(),
  row: null as unknown,
  lockResult: 0,
  updateFails: false,
  downloadGate: null as Promise<void> | null,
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
  editTableMissing: () => false,
  deletedMessageIdsStrict: vi.fn(async (ids: number[]) => {
    if (state.deletedFails) throw new Error('database down');
    return new Set(ids.filter((id) => state.deleted.has(id)));
  }),
}));
vi.mock('../../chat/attachmentStorage', () => ({
  downloadChatAttachment: vi.fn(async (id: string) => {
    await state.downloadGate;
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
  readAvatarConfig: vi.fn(async () => state.row),
  upsertAvatarConfig: vi.fn(async (_type: string, id: string, json: string, _previous: unknown, _by: unknown, _when: unknown, tx?: unknown) => {
    if (!tx) throw new Error('written outside the transaction');
    state.drawings.push({ id, json });
  }),
  deleteAvatarConfig: vi.fn(),
}));
vi.mock('../../prisma', () => {
  const agents = [
    { id_agent: 48, code: 'nova', display_name: 'Nova', id_subprocess: 137, is_active: true, avatar_url: null },
    { id_agent: 49, code: 'atlas', display_name: 'Atlas', id_subprocess: 138, is_active: true, avatar_url: null },
  ];
  // Only the relation filter of the real query: the delivery rows of one agent.
  const withDeliveries = (m: Message, idAgent: number) => ({ ...m, deliveries: state.deliveries.has(`${m.id}:${idAgent}`) ? [{ id_agent: idAgent }] : [] });
  type DeliverySelect = { deliveries: { where: { id_agent: number } } };
  const inRange = (rows: Array<{ id_user: string; created_at: Date }>) =>
    vi.fn(async ({ where }: { where: { created_at: { gte: Date; lte: Date } } }) => rows.filter((r) => r.created_at >= where.created_at.gte && r.created_at <= where.created_at.lte));
  const prisma = {
      agent: {
        findFirst: vi.fn(async ({ where }: { where: { code: string } }) => agents.find((a) => a.code === where.code.toLowerCase()) ?? null),
        findMany: vi.fn(async () => agents),
        findUnique: vi.fn(async () => ({ avatar_url: null, avatar_updated_at: state.photoAt })),
        update: vi.fn(async (args: { where: { id_agent: number }; data: Record<string, unknown> }) => {
          if (state.updateFails) throw new Error('update failed');
          state.agentUpdates.push(args);
          return { avatar_url: null };
        }),
      },
      user: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => state.users.get(where.id) ?? null) },
      chatMessage: {
        findUnique: vi.fn(async ({ where, select }: { where: { id: number }; select: DeliverySelect }) => {
          const message = state.messages.find((m) => m.id === where.id);
          return message ? { ...withDeliveries(message, select.deliveries.where.id_agent), conversation: state.conversations.get(message.id_conversation) } : null;
        }),
        findMany: vi.fn(async ({ where, select }: { where: { id_conversation: number; id: { gt: number }; role: string }; select: DeliverySelect }) =>
          state.messages
            .filter((m) => m.id_conversation === where.id_conversation && m.id > where.id.gt && m.role === where.role)
            .map((m) => withDeliveries(m, select.deliveries.where.id_agent))
        ),
      },
      chatProjectMember: {
        count: vi.fn(async ({ where }: { where: { id_project: number; id_user: string } }) => (state.members.has(`${where.id_project}:${where.id_user}`) ? 1 : 0)),
      },
      chatParticipant: {
        count: vi.fn(async ({ where }: { where: { id_conversation: number; id_user: string } }) => (state.participants.has(`${where.id_conversation}:${where.id_user}`) ? 1 : 0)),
      },
      emailAgentShare: { findMany: (args: never) => inRange(state.shares)(args) },
      chatProjectGrant: { findMany: (args: never) => inRange(state.grants)(args) },
      chatMessageEdit: {
        findMany: vi.fn(async ({ where }: { where: { id_notice_message: { in: number[] } } }) =>
          where.id_notice_message.in.filter((id) => state.deleteNotices.has(id)).map((id) => ({ id_notice_message: id }))
        ),
      },
      chatAttachment: {
        // Applies the filters of the real query, so a wrong filter fails here.
        findMany: vi.fn(
          async ({ where }: { where: { file_name?: string; message: { id?: number; id_conversation: number; OR: Array<Record<string, unknown>> } } }) =>
            state.attachments
              .filter((a) => {
                const message = state.messages.find((m) => m.id === a.id_message)!;
                return (
                  message.id_conversation === where.message.id_conversation &&
                  (where.message.id === undefined || message.id === where.message.id) &&
                  where.message.OR.some((rule) =>
                    Object.entries(rule).every(([k, v]) => {
                      const value = (message as unknown as Record<string, unknown>)[k];
                      return typeof v === 'object' && v ? Number(value) > (v as { gt: number }).gt : value === v;
                    })
                  ) &&
                  (!where.file_name || a.file_name.toLowerCase() === where.file_name.toLowerCase())
                );
              })
              .sort((a, b) => b.id - a.id)
              .map((a) => ({ ...a, message: { id_agent_author: state.messages.find((m) => m.id === a.id_message)!.id_agent_author } }))
        ),
      },
      subprocessUserCompany: { findMany: vi.fn(async () => []) },
      userAuditLog: {
        create: vi.fn(async ({ data }: { data: Record<string, string> }) => {
          if (state.auditFails) throw new Error('audit down');
          state.audits.push(data);
        }),
        findMany: vi.fn(async ({ where }: { where: { user_id: string; action: string } }) =>
          state.audits.filter((row) => row.user_id === where.user_id && row.action === where.action)
        ),
      },
      $queryRaw: vi.fn(async () => [{ r: state.lockResult }]),
      // Undoes the audit rows and the agent changes when the work fails, as the database does.
      $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => {
        const before = { audits: [...state.audits], agentUpdates: [...state.agentUpdates], drawings: [...state.drawings] };
        try {
          return await work(prisma);
        } catch (error) {
          Object.assign(state, before);
          throw error;
        }
      }),
  };
  return { prisma };
});

import { nombreSeguro } from '../../../puente-hilos/src/hilos.mjs';
import { bridgeFileName, MAX_ATTEMPTS, resetAgentImageLimits } from '../agent-request';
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
  delivered_at: ago(0.09),
  user_agent: 'Mozilla/5.0',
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
  state.deletedFails = false;
  state.members = new Set(['7:owner']);
  state.participants = new Set(['10:owner', '10:other']);
  state.shares = [];
  state.grants = [];
  state.deleteNotices = new Set();
  state.row = null;
  state.lockResult = 0;
  state.updateFails = false;
  state.downloadGate = null;
  resetAgentImageLimits();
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
  expect(state.audits.filter((row) => row.action !== 'AGENT_IMAGE_REFUSED')).toEqual([]);
};
/** Forget the last change, so that the next call of the same test is judged on its own. */
const again = () => {
  state.agentUpdates = [];
  state.audits = [];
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
    expect(result).toMatchObject({ status: 200, body: { agent: 'nova', message: 'Listo. La foto de perfil ahora es "logo.png", enviada por la persona.' } });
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

  const fromAgent = (id: number, agent = 48) => message(id, { role: 'agent', id_user_author: null, id_agent_author: agent, user_agent: null });

  it('takes the image the agent sent after the message, and says who sent it', async () => {
    state.attachments = [];
    state.messages.push(fromAgent(101));
    attach(101, 'generated.png', await png());
    expect((await photo()).body.message).toBe('Listo. La foto de perfil ahora es "generated.png", enviada por usted.');
  });

  it('a reference of the person and a generated image: asks for the name', async () => {
    state.messages.push(fromAgent(101));
    attach(101, 'generated.png', await png());
    const result = await photo();
    expect(result.status).toBe(400);
    expect(result.body.error).toContain('generated.png, logo.png');
    expect((await photo({ fileName: 'generated.png' })).body.message).toContain('generated.png');
  });

  it('project: a generated image not published yet is never replaced by the reference of the person', async () => {
    state.conversations.set(10, { kind: 'project', id_agent: 48, id_user: 'owner', archived: false, id_project: 7 });
    const early = await photo({ fileName: 'generated.png' });
    expect(early.status).toBe(404);
    expect(early.body.error).toMatch(/En un proyecto.*siguiente mensaje de la persona/);
    nothingChanged();
    // The bridge publishes the file after the turn; then the person writes again.
    state.messages.push(fromAgent(101), message(102));
    attach(101, 'generated.png', await png());
    const next = await photo({ idMessage: 102 });
    expect(next.status).toBe(404);
    expect(next.body.error).toContain('no trae una imagen');
    expect((await photo({ idMessage: 102, fileName: 'generated.png' })).body.message).toContain('"generated.png", enviada por usted');
  });

  it('never takes an image of another person, another agent, another conversation or a deleted message', async () => {
    state.attachments = [];
    state.messages.push(
      message(101, { id_user_author: 'other' }),
      fromAgent(102, 49),
      message(103, { id_conversation: 11 }),
      fromAgent(104),
      message(105)
    );
    state.deleted.add(104);
    for (const id of [101, 102, 103, 104]) attach(id, 'secret.png', await png());
    expect((await photo({ idMessage: 105 })).status).toBe(404);
    expect((await photo({ idMessage: 105, fileName: 'secret.png' })).status).toBe(404);
    nothingChanged();
  });

  describe('name shown by the bridge: <message id>-<clean name>', () => {
    beforeEach(() => {
      state.conversations.set(10, { kind: 'project', id_agent: 48, id_user: 'owner', archived: false, id_project: 7 });
      state.attachments = [];
      state.messages = [message(5123), message(5124)];
    });
    const shown = (fileName: string) => photo({ idMessage: 5124, fileName });

    it('a photo alone, then the request: finds it', async () => {
      await attach(5123, 'foto.png', await png());
      expect((await shown('5123-foto.png')).body.message).toBe('Listo. La foto de perfil ahora es "foto.png", enviada por la persona.');
    });

    it.each(['Mi foto de perfil año.png', 'Jose\u0301 "nuevo": 1/2?.png', '..oculto.png', `${'a'.repeat(170)}.png`])('cleans like the bridge: %s', async (name) => {
      expect(bridgeFileName(name)).toBe(nombreSeguro(name));
      await attach(5123, name, await png());
      expect((await shown(`./adjuntos/${nombreSeguro(name, '5123-')}`)).status).toBe(200);
    });

    it('an exact name wins', async () => {
      await attach(5123, 'foto.png', await png());
      await attach(5124, '5123-foto.png', await png());
      expect((await shown('5123-foto.png')).body.message).toContain('"5123-foto.png"');
    });

    it('two images of the message with the same clean name: refused', async () => {
      await attach(5123, 'a:b.png', await png());
      await attach(5123, 'a?b.png', await png());
      const result = await shown('5123-a_b.png');
      expect(result.status).toBe(400);
      expect(result.body.error).toContain('varias imágenes con ese nombre');
      nothingChanged();
    });

    it('refuses other conversations, authors, messages and deleted ones, and lists only usable names', async () => {
      state.conversations.set(11, { kind: 'project', id_agent: 48, id_user: 'owner', archived: false, id_project: 7 });
      state.messages.unshift(message(90, { id_conversation: 11 }), message(91, { id_user_author: 'other' }), message(92));
      state.deleted.add(92);
      for (const id of [90, 91, 92]) await attach(id, `hidden${id}.png`, await png());
      await attach(5123, 'foto.png', await png());
      await attach(5123, 'notes.pdf', await png(), { content_type: 'application/pdf' });
      for (const name of ['90-hidden90.png', '91-hidden91.png', '92-hidden92.png', '5124-foto.png', '9999999999-foto.png']) {
        const result = await shown(name);
        expect(result.status).toBe(404);
        expect(result.body.error).toContain('Imágenes disponibles: foto.png. En un proyecto');
      }
      nothingChanged();
    });

    it('lists five names at most, also without a name', async () => {
      for (let i = 1; i <= 7; i += 1) await attach(5123, `p${i}.png`, await png());
      expect((await photo({ idMessage: 5124 })).body.error).toContain('Imágenes disponibles: p7.png, p6.png, p5.png, p4.png, p3.png. ');
    });
  });

  it('an image of an earlier message needs its name', async () => {
    state.messages.push(message(101));
    expect((await photo({ idMessage: 101 })).status).toBe(404);
    expect((await photo({ idMessage: 101, fileName: 'LOGO.png' })).status).toBe(200);
  });

  it('asks which one when the message has several', async () => {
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

  it('the change and its audit row go together: if one fails, neither stays', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    state.auditFails = true;
    expect((await photo()).status).toBe(500);
    expect((await photo({ action: 'figure', figure: 'zorro' })).status).toBe(500);
    nothingChanged();
    state.auditFails = false;
    state.updateFails = true;
    expect((await photo()).status).toBe(500);
    expect((await photo({ action: 'figure', figure: 'zorro' })).status).toBe(500);
    nothingChanged();
    expect(state.invalidated).toBe(0);
    state.updateFails = false;
    expect((await photo()).status).toBe(200);
  });
});

describe('the message being served', () => {
  const REPEAT = 'Pida a la persona que repita su solicitud';

  it('refuses the message of an authorised person when someone else wrote to the agent after it', async () => {
    state.conversations.set(10, { kind: 'group', id_agent: 48, id_user: 'owner', archived: false });
    state.messages.push(message(101, { id_user_author: 'other' }));
    state.deliveries = new Set(['100:48', '101:48']);
    const result = await photo();
    expect(result.status).toBe(403);
    expect(result.body.error).toContain(REPEAT);
    nothingChanged();
    // A message for another agent does not start a turn of this one.
    state.deliveries = new Set(['100:48', '101:49']);
    expect((await photo()).status).toBe(200);
  });

  it('a quick second message of the same person does not break the request', async () => {
    state.messages.push(message(101), message(102));
    expect((await photo()).status).toBe(200);
  });

  it('refuses when a message inserted by the app came after it, but not a delete notice', async () => {
    state.messages.push(message(101, { user_agent: null }));
    expect((await photo()).body.error).toContain(REPEAT);
    nothingChanged();
    state.messages[1] = message(101);
    state.deleteNotices.add(101);
    expect((await photo()).status).toBe(200);
  });

  it('authorises one change', async () => {
    expect((await photo()).status).toBe(200);
    const second = await photo({ action: 'figure', figure: 'zorro' });
    expect(second.status).toBe(409);
    expect(second.body.error).toContain('ya se usó');
    expect(state.agentUpdates).toHaveLength(1);
    expect(state.drawings).toEqual([]);
    // Message 1001 is not message 100, and a new message authorises again.
    state.messages.push(message(1001));
    expect((await photo({ idMessage: 1001, action: 'figure', figure: 'zorro' })).status).toBe(200);
  });

  it('two calls at the same time: the one without the lock changes nothing', async () => {
    state.lockResult = -1;
    expect((await photo()).status).toBe(409);
    nothingChanged();
  });

  it('a refused attempt does not use the message up', async () => {
    expect((await photo({ action: 'figure', figure: 'dragon' })).status).toBe(400);
    expect((await photo({ action: 'figure', figure: 'zorro' })).status).toBe(200);
  });

  it.each([
    ['a background job', () => (state.messages[0].user_agent = null)],
    ['the meeting summary', () => (state.messages[0].user_agent = 'SynerLink meeting recorder')],
    ['a shared mail', () => state.shares.push({ id_user: 'owner', created_at: new Date(state.messages[0].created_at.getTime() + 2) })],
    ['a project grant', () => state.grants.push({ id_user: 'owner', created_at: state.messages[0].created_at })],
    ['a delete notice', () => state.deleteNotices.add(100)],
  ])('is not one that the app inserted: %s', async (_name, change) => {
    change();
    const result = await photo();
    expect(result.status).toBe(403);
    expect(result.body.error).toContain('no lo escribió la persona');
    nothingChanged();
  });

  it('is refused when the deleted-message check fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    state.deletedFails = true;
    const result = await photo();
    expect(result.status).toBe(503);
    expect(result.body.error).toContain('Intente de nuevo');
    nothingChanged();
  });
});

describe('limits', () => {
  it('processes two photos at a time and tells the third to try again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let open = () => {};
    state.downloadGate = new Promise<void>((resolve) => (open = resolve));
    state.messages.push(message(101), message(102));
    const calls = [100, 101, 102].map((idMessage) => photo({ idMessage, fileName: 'logo.png' }));
    const busy = await Promise.race(calls);
    expect(busy.status).toBe(503);
    expect(busy.body.error).toContain('Intente de nuevo');
    open();
    expect((await Promise.all(calls)).map((r) => r.status).sort()).toEqual([200, 200, 503]);
    // The places are free again.
    state.messages.push(message(103));
    expect((await photo({ idMessage: 103, fileName: 'logo.png' })).status).toBe(200);
  });

  it('limits the attempts of one agent, not of the others', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) expect((await photo({ action: 'figure', figure: 'dragon' })).status).toBe(400);
    const result = await photo();
    expect(result.status).toBe(429);
    expect(result.body).toMatchObject({ rejected: true, error: expect.stringContaining('10 minutos') });
    expect(state.audits).toHaveLength(MAX_ATTEMPTS);
    expect((await photo({ agentCode: 'atlas' })).status).toBe(403);
    nothingChanged();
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
    again();
    asks('other');
    const result = await photo();
    expect(result.status).toBe(403);
    expect(result.body.error).toMatch(/administrador, el responsable .* o la persona a la que está asignado/);
    nothingChanged();
    expect(state.audits).toEqual([
      expect.objectContaining({
        user_id: 'other',
        performed_by: 'other@example.com',
        action: 'AGENT_IMAGE_REFUSED',
        details: 'Agent nova: photo refused, not_manager (by the agent, conversation 10, message 100)',
      }),
    ]);
  });

  it('group: the author of the message decides, and the message must have reached this agent', async () => {
    state.conversations.set(10, { kind: 'group', id_agent: 48, id_user: 'owner', archived: false });
    expect((await photo()).status).toBe(403);
    state.deliveries.add('100:48');
    expect((await photo()).status).toBe(200);
    again();
    // The author left the group.
    state.participants.delete('10:owner');
    expect((await photo()).body.error).toContain('ya no participa');
    // The owner created the group, but someone else wrote the message.
    state.messages = [message(100, { id_user_author: 'other' })];
    expect((await photo()).status).toBe(403);
    nothingChanged();
  });

  it('project: own thread, or a thread of another agent only when the message was delivered to it', async () => {
    state.conversations.set(10, { kind: 'project', id_agent: 48, id_user: 'other', archived: false, id_project: 7 });
    expect((await photo()).status).toBe(200);
    again();
    // Own thread, but the message mentioned only another agent: it is born delivered.
    state.messages[0].delivered_at = state.messages[0].created_at;
    state.deliveries = new Set(['100:49']);
    expect((await photo()).body.error).toContain('no iba dirigido');
    nothingChanged();
    state.deliveries = new Set();
    state.messages[0].delivered_at = null;
    // The author is not a member any more.
    state.members.clear();
    expect((await photo()).body.error).toContain('ya no participa');
    nothingChanged();
    state.members.add('7:owner');
    state.conversations.set(10, { kind: 'project', id_agent: 49, id_user: 'other', archived: false, id_project: 7 });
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
    ['a deleted message', () => state.deleted.add(100)],
    ['a message of the agent', () => (state.messages[0] = message(100, { role: 'agent', id_user_author: null, id_agent_author: 48 }))],
    ['an inactive person', () => (state.users.get('owner')!.isActive = false)],
    ['a supplier', () => (state.users.get('owner')!.role = 'supplier')],
    ['a message of another conversation', () => (state.messages[0].id_conversation = 11)],
  ])('rejects %s', async (_name, change) => {
    change();
    expect(await photo()).toMatchObject({ status: 403, body: { error: 'No se pudo comprobar quién escribió el mensaje.' } });
    nothingChanged();
  });

  it('accepts a message of a long turn, not an older one', async () => {
    state.messages[0].created_at = ago(1.3);
    expect((await photo()).body.error).toContain('ya no es reciente');
    nothingChanged();
    state.messages[0].created_at = ago(1.2);
    expect((await photo()).status).toBe(200);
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
    again();
    const removed = await photo({ action: 'remove_photo' });
    expect(removed.status).toBe(200);
    expect(removed.body.message).toContain('Como no hay un dibujo guardado');
    expect(state.agentUpdates[0].data).toMatchObject({ avatar_blob: null, avatar_updated_at: null });
    expect(state.audits[0].details).toContain('photo removed');
    again();
    state.row = { configJson: '{}' };
    expect((await photo({ action: 'remove_photo' })).body.message).toBe('Listo. Se quitó la foto y volvió el dibujo.');
  });
});
