import { beforeEach, describe, expect, it, vi } from 'vitest';

const findUnique = vi.hoisted(() => vi.fn());
vi.mock('../../prisma', () => ({ prisma: { agent: { findUnique } } }));
vi.mock('../../avatar/store', () => ({ readAvatarConfig: vi.fn().mockResolvedValue(null) }));

import sharp from 'sharp';
import { GET } from '../../../app/api/agent-app/icon/[token]/route';
import { signIconToken, type IconVariant } from '../icon-token';
import { agentIconSrc } from '../icons';
import { currentSource, loadAgentImage, type AgentImageInfo } from '../image';

const agent: AgentImageInfo = { idAgent: 1, code: 'horus', displayName: 'Orus', avatarUrl: null, avatarVersion: 1000 };
let photo: Buffer;
let row: Record<string, unknown> | null;

const get = (token: string) => GET(new Request('http://x.test/'), { params: Promise.resolve({ token }) });
const link = (variant: IconVariant, version = currentSource(agent).version, idAgent = 1) =>
  signIconToken({ idAgent, version, variant })!;

beforeEach(async () => {
  vi.stubEnv('NEXTAUTH_SECRET', 'unit-test-secret-1234567890');
  vi.stubEnv('SYNERLINK_ENTORNO', '');
  photo = await sharp({ create: { width: 300, height: 500, channels: 3, background: '#c02020' } }).jpeg().toBuffer();
  row = {
    id_agent: 1,
    code: 'horus',
    display_name: 'Orus',
    avatar_url: null,
    avatar_updated_at: new Date(1000),
    avatar_blob: photo,
    is_active: true,
  };
  findUnique.mockImplementation(async ({ where }: { where: { id_agent: number } }) => (where.id_agent === 1 ? row : null));
});

describe('version of the image', () => {
  it('changes with the photo, the file and the name', () => {
    const versions = [
      agent,
      { ...agent, avatarVersion: 2000 },
      { ...agent, avatarVersion: null, avatarUrl: '/agents/orus.jpg' },
      { ...agent, avatarVersion: null, avatarUrl: '/agents/other.jpg' },
      { ...agent, avatarVersion: null },
      { ...agent, avatarVersion: null, displayName: 'Horus' },
    ].map((a) => currentSource(a).version);
    expect(new Set(versions).size).toBe(versions.length);
  });

  it('never reads a file outside the folder of the agents', async () => {
    for (const avatarUrl of ['/agents/../secret.png', '/agents/a/b.png', 'https://evil.test/agents/a.png', '/etc/passwd', '/agents/a.svg']) {
      expect(await loadAgentImage({ ...agent, avatarVersion: null, avatarUrl })).toBeNull();
    }
  });
});

describe('icon route', () => {
  it('delivers a square PNG of the signed size, with safe headers', async () => {
    for (const [variant, size] of [['180', 180], ['192', 192], ['512', 512], ['maskable-512', 512]] as const) {
      const response = await get(link(variant));
      expect(response.status).toBe(200);
      const { width, height, format } = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
      expect([width, height, format]).toEqual([size, size, 'png']);
      expect(response.headers.get('content-type')).toBe('image/png');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('content-security-policy')).toContain('sandbox');
      expect(response.headers.get('cache-control')).toContain('private');
    }
  });

  it('gives one single answer to every link that does not work', async () => {
    const good = link('192');
    const answers = new Set<string>();
    const read = async (token: string) => {
      const response = await get(token);
      answers.add(JSON.stringify([response.status, [...response.headers], await response.text()]));
    };
    await read('horus');
    await read(`${good}x`);
    await read(link('192', 'p1'));
    await read(link('192', currentSource(agent).version, 99));
    row = { ...row, avatar_updated_at: new Date(2000) };
    await read(good);
    row = { ...row, avatar_updated_at: new Date(1000), is_active: false };
    await read(good);
    vi.stubEnv('NEXTAUTH_SECRET', '');
    await read(good);
    expect(answers.size).toBe(1);
    expect([...answers][0]).toMatch(/^\[404,/);
    expect([...answers][0]).not.toMatch(/orus/i);
  });

  it('uses the initials inside the page when the server cannot sign', async () => {
    expect(await agentIconSrc(agent, '180')).toMatch(/^\/api\/agent-app\/icon\//);
    vi.stubEnv('NEXTAUTH_SECRET', '');
    expect(await agentIconSrc(agent, '180')).toMatch(/^data:image\/png;base64,/);
  });
});
