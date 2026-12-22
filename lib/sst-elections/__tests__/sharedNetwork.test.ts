import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ voted: new Set<number>(), voters: 1000 }));

vi.mock('@/lib/mssqlPool', () => ({ withMssqlPool: (fn: (pool: unknown) => unknown) => fn({}) }));
vi.mock('@/lib/sst-elections/db', () => {
  const election = {
    id: 7, publicCode: 'abcdefghjk', company: 'Test', committee: 'copasst', title: 'Test', description: null,
    periodLabel: null, seats: 1, status: 'open', opensAt: null, closesAt: null,
  };
  return {
    ElectionsUnavailableError: class extends Error {},
    getElectionByCode: async () => election,
    listCandidates: async () => [],
    candidatePhoto: async () => ({ bytes: Buffer.from('x'), type: 'image/png' }),
    findVoter: async (_pool: unknown, _id: number, document: string) => {
      const id = Number(document) - 1_000_000;
      return id >= 0 && id < store.voters ? { id, fullName: 'Ana Test', votedAt: store.voted.has(id) ? 'x' : null } : null;
    },
    castBallot: async (_pool: unknown, _id: number, voterId: number) => {
      if (store.voted.has(voterId)) return { ok: false, reason: 'already' };
      store.voted.add(voterId);
      return { ok: true, receipt: 'ABCD2345' };
    },
  };
});

import { GET as readElection } from '@/app/api/public/sst-elections/[code]/route';
import { POST as identify } from '@/app/api/public/sst-elections/[code]/identify/route';
import { GET as readPhoto } from '@/app/api/public/sst-elections/[code]/photo/[candidateId]/route';
import { POST as vote } from '@/app/api/public/sst-elections/[code]/vote/route';

const code = 'abcdefghjk';
const ctx = { params: Promise.resolve({ code }) };

function request(headers: Record<string, string>, body?: unknown): Request {
  return new Request('http://localhost/', { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
}

describe('voters who share one network', () => {
  beforeEach(() => {
    store.voted.clear();
    process.env.NEXTAUTH_SECRET = 'test-secret';
  });

  it.each([
    ['the same public IP', { 'x-forwarded-for': '203.0.113.9:5000' }],
    ['no readable IP', {}],
  ])('lets 1000 people vote at the same time from %s', async (_label, headers: Record<string, string>) => {
    const statuses = await Promise.all(
      Array.from({ length: store.voters }, async (_, i) => {
        const page = await readElection(request(headers), ctx);
        const photos = await Promise.all(
          Array.from({ length: 8 }, (_p, n) => readPhoto(request(headers), { params: Promise.resolve({ code, candidateId: String(n + 1) }) }))
        );
        const id = await identify(request(headers, { document: String(1_000_000 + i), fullName: 'Ana Test' }), ctx);
        const { token } = await id.json();
        const cast = await vote(request(headers, { token, candidateId: null }), ctx);
        return [page.status, ...photos.map((p) => p.status), id.status, cast.status];
      })
    );
    expect(new Set(statuses.map((s) => s.join()))).toEqual(new Set([[200, ...Array(8).fill(200), 200, 201].join()]));
    expect(store.voted.size).toBe(store.voters);
  });

  it('still blocks guessing the name of one document without blocking the rest of the network', async () => {
    const headers = { 'x-forwarded-for': '203.0.113.20' };
    const attempt = (document: string, fullName: string) => identify(request(headers, { document, fullName }), ctx).then((r) => r.status);
    for (let i = 0; i < 5; i++) expect(await attempt('1000001', 'Wrong Name')).toBe(404);
    expect(await attempt('1000001', 'Ana Test')).toBe(429);
    expect(await attempt('1000002', 'Ana Test')).toBe(200);
  });

  it('refuses the second vote of the same person', async () => {
    const id = await identify(request({}, { document: '1000003', fullName: 'Ana Test' }), ctx);
    const { token } = await id.json();
    expect((await vote(request({}, { token, candidateId: null }), ctx)).status).toBe(201);
    expect((await vote(request({}, { token, candidateId: null }), ctx)).status).toBe(409);
  });
});
