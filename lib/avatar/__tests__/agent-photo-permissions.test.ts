import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveManageReason } from '../service';
import { sniffPhotoMime } from '../photo-signature';

/**
 * Who may upload, replace or remove an ASSISTANT'S PHOTO (2026-12-07, Nicolás
 * msg 48169/48171: Adriana, Nova's owner, could not change it). Same rule as
 * the drawn avatar: administrator, owner (agent_profile.owner_email) or the
 * only person it is assigned to. Anyone else -> 403, even if they chat with it.
 * Exercised through the real route with session, database and chat access faked.
 */

const state = vi.hoisted(() => ({
  email: 'otra@empresa.com' as string | null,
  admins: new Set<string>(),
  owners: new Map<number, string>(),
  /** [id_agent, operator email] */
  operators: [] as Array<[number, string]>,
  updates: [] as Array<{ where: unknown; data: Record<string, unknown> }>,
}));

vi.mock('../../chat/http', async () => {
  // Same responses as lib/chat/http.ts, without its auth imports (geo, sessions).
  const { NextResponse } = await import('next/server');
  const json = (status: number) => (error?: string) => NextResponse.json({ error: error ?? 'error' }, { status });
  return {
    resolveSessionUser: vi.fn(async () => (state.email ? { id: 'u1', email: state.email } : null)),
    jsonNoStore: (data: unknown) => NextResponse.json(data, { status: 200 }),
    unauthorized: () => json(401)('Unauthorized'),
    forbidden: json(403),
    badRequest: json(400),
    serverError: (context: string, error: unknown) => {
      console.error(context, error);
      return json(500)('Internal server error');
    },
  };
});
vi.mock('../../access-control', () => ({
  checkAdminPrivileges: vi.fn(async (email: string) => state.admins.has(email)),
}));
vi.mock('../../chat/access', () => ({
  invalidateChatAccessCache: vi.fn(),
  getChatAccess: vi.fn(async () => ({
    canUseChat: true,
    agents: [{ idAgent: 48, code: 'nova', displayName: 'Nova', avatarUrl: '/agents/nova.jpg', avatarVersion: 1 }],
  })),
}));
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
          const ids = [...state.owners.entries()].filter(([, owner]) => owner === ownerEmail).map(([id]) => ({ id_agent: id }));
          return { recordset: ids };
        },
      };
      return req;
    },
  };
  return { sql: { NVarChar: () => 'nvarchar', Int: 'int' }, withMssqlPool: async (fn: (p: typeof pool) => unknown) => fn(pool) };
});
vi.mock('../../prisma', () => ({
  prisma: {
    agent: {
      findMany: vi.fn(async () => [{ id_agent: 48, id_subprocess: 137 }]),
      findUnique: vi.fn(async () => ({ avatar_url: '/agents/nova.jpg' })),
      update: vi.fn(async (args: { where: unknown; data: Record<string, unknown> }) => {
        state.updates.push(args);
        return {};
      }),
    },
    subprocessUserCompany: {
      findMany: vi.fn(async () =>
        state.operators.map(([id, email]) => ({ id_subprocess: id === 48 ? 137 : 0, companyUser: { user: { email } } }))
      ),
    },
  },
}));
vi.mock('../store', () => ({
  AvatarStoreUnavailableError: class extends Error {},
  readAvatarConfigs: vi.fn(async () => new Map()),
  readAvatarConfig: vi.fn(async () => null),
  upsertAvatarConfig: vi.fn(),
  deleteAvatarConfig: vi.fn(),
}));

const { POST, DELETE } = await import('../../../app/api/chat/agents/[code]/avatar/route');

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

function upload(bytes: Uint8Array, type: string) {
  const form = new FormData();
  form.append('file', new File([bytes as Uint8Array<ArrayBuffer>], 'foto', { type }));
  return new Request('http://localhost/api/chat/agents/nova/avatar', { method: 'POST', body: form });
}
const params = { params: Promise.resolve({ code: 'nova' }) };
// The route only reads formData() from the request.
const post = (bytes: Uint8Array, type: string) => POST(upload(bytes, type) as never, params);
const del = () => DELETE(new Request('http://localhost/api/chat/agents/nova/avatar', { method: 'DELETE' }) as never, params);

beforeEach(() => {
  state.email = 'otra@empresa.com';
  state.admins = new Set(['admin@gsslatam.com']);
  state.owners = new Map([[48, 'adriana.osorio@onelatampharma.com']]);
  state.operators = [
    [48, 'adriana.osorio@onelatampharma.com'],
    [48, 'otra@empresa.com'],
  ];
  state.updates = [];
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

describe('resolveManageReason (permission matrix)', () => {
  it.each([
    [{ isOwner: true, isAssigned: false, isAdmin: false }, 'responsable'],
    [{ isOwner: false, isAssigned: true, isAdmin: false }, 'assigned'],
    [{ isOwner: false, isAssigned: false, isAdmin: true }, 'administrador'],
    [{ isOwner: true, isAssigned: true, isAdmin: true }, 'responsable'],
    [{ isOwner: false, isAssigned: false, isAdmin: false }, null],
  ])('%o -> %s', (flags, expected) => {
    expect(resolveManageReason(flags)).toBe(expected);
  });
});

describe('POST/DELETE /api/chat/agents/<code>/avatar', () => {
  it('without session: 401', async () => {
    state.email = null;
    expect((await post(JPEG, 'image/jpeg')).status).toBe(401);
    expect((await del()).status).toBe(401);
  });

  it('administrator: uploads and removes', async () => {
    state.email = 'admin@gsslatam.com';
    expect((await post(JPEG, 'image/jpeg')).status).toBe(200);
    expect((await del()).status).toBe(200);
    expect(state.updates).toHaveLength(2);
  });

  it('owner (agent_profile.owner_email), even if another person also operates it: uploads, replaces and removes', async () => {
    state.email = 'adriana.osorio@onelatampharma.com';
    expect((await post(JPEG, 'image/jpeg')).status).toBe(200);
    expect((await post(JPEG, 'image/jpeg')).status).toBe(200);
    const res = await del();
    expect(res.status).toBe(200);
    expect(state.updates.at(-1)?.data).toMatchObject({ avatar_blob: null, avatar_mime: null, avatar_updated_at: null });
    expect(console.info).toHaveBeenCalledWith(expect.stringContaining('adriana.osorio@onelatampharma.com (responsable) subió la foto'));
  });

  it('assigned only to that person (not owner, not admin): allowed', async () => {
    state.owners = new Map();
    state.operators = [[48, 'solo@empresa.com']];
    state.email = 'solo@empresa.com';
    expect((await post(JPEG, 'image/jpeg')).status).toBe(200);
    expect((await del()).status).toBe(200);
  });

  it('another user who only chats with it: 403 and nothing is written', async () => {
    state.email = 'otra@empresa.com';
    expect((await post(JPEG, 'image/jpeg')).status).toBe(403);
    expect((await del()).status).toBe(403);
    expect(state.updates).toHaveLength(0);
  });

  it('keeps the file checks for an allowed owner: SVG, disguised SVG, oversize and empty are rejected', async () => {
    state.email = 'adriana.osorio@onelatampharma.com';
    expect((await post(SVG, 'image/svg+xml')).status).toBe(400);
    expect((await post(SVG, 'image/jpeg')).status).toBe(400);
    const big = new Uint8Array(512 * 1024 + 1);
    big.set(JPEG);
    expect((await post(big, 'image/jpeg')).status).toBe(400);
    expect((await post(new Uint8Array(0), 'image/jpeg')).status).toBe(400);
    expect(state.updates).toHaveLength(0);
  });
});

describe('sniffPhotoMime', () => {
  it('recognises JPEG, PNG and WebP and nothing else', () => {
    expect(sniffPhotoMime(JPEG)).toBe('image/jpeg');
    expect(sniffPhotoMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffPhotoMime(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffPhotoMime(SVG)).toBeNull();
    expect(sniffPhotoMime(new Uint8Array(0))).toBeNull();
  });
});
