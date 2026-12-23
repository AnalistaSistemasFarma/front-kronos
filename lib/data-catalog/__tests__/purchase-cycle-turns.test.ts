import { describe, expect, it, vi } from 'vitest';
import { estimateLoad } from '../../my-dashboards/load-cost';
import { createPageFacts } from '../../my-dashboards/loading/page-facts';
import type { SourceDefinition } from '../../my-dashboards/sources/registry';
import type { CatalogEntry } from '../../my-dashboards/types';

vi.mock('../../prisma', () => ({ prisma: {} }));
vi.mock('../../mssqlPool', () => ({ getPool: vi.fn(), sql: {} }));
vi.mock('../../my-dashboards/db', () => ({ closeLaneSession: vi.fn(), companySapGetAll: vi.fn(), sapCompanies: vi.fn() }));
vi.mock('../../my-dashboards/loading/store-db', () => ({ createDbLaneLease: vi.fn() }));
import { laneTurns } from '../purchase-cycle-store';

describe('purchase cycle job: turns with the dashboards on a SAP server', () => {
  function lease() {
    const log: string[] = [];
    const state = { busy: 0, wanted: false, held: true };
    return {
      log,
      state,
      lease: {
        acquire: async (lane: string) => (state.busy-- > 0 ? false : (log.push(`acquire ${lane}`), (state.held = true))),
        renew: async () => ({ held: state.held, wanted: state.wanted }),
        release: async (lane: string) => void log.push(`release ${lane}`),
      },
    };
  }

  it('waits for the server, keeps it between reads and closes the session before leaving it', async () => {
    const l = lease();
    l.state.busy = 2;
    const turns = laneTurns(l.lease, async (lane) => void l.log.push(`logout ${lane}`), 1);
    await turns.run('a', async () => l.log.push('read 1'));
    await turns.run('a', async () => l.log.push('read 2'));
    await turns.run('b', async () => l.log.push('read 3'));
    await turns.release();
    expect(l.log).toEqual(['acquire a', 'read 1', 'read 2', 'logout a', 'release a', 'acquire b', 'read 3', 'logout b', 'release b']);
  });

  it('gives the server up when a dashboard waits, and takes it again when the turn was lost', async () => {
    const l = lease();
    const turns = laneTurns(l.lease, async () => undefined, 1);
    await turns.run('a', async () => l.log.push('read 1'));
    l.state.wanted = true;
    await turns.run('a', async () => l.log.push('read 2'));
    l.state.wanted = false;
    l.state.held = false;
    await turns.run('a', async () => l.log.push('read 3'));
    expect(l.log).toEqual(['acquire a', 'read 1', 'release a', 'acquire a', 'read 2', 'acquire a', 'read 3']);
  });
});

describe('a source with its own stored rows on a page', () => {
  it('shows when those rows were refreshed, not when the page read them', async () => {
    const page = createPageFacts({
      viewer: { userId: 'u', email: '', role: null, companyIds: [3] },
      runtime: undefined as never,
      stamp: '',
      today: '2026-12-22',
      fresh: false,
      revalidate: true,
      now: () => 9_000,
      loadWhole: async () => ({ set: { facts: [{ a: 1 }], truncated: false, companyId: 3, refreshedAt: 5_000 }, loadedAt: 9_000 }),
      onStatus: () => undefined,
    });
    const group = page.group({ key: 'purchase_cycle' } as SourceDefinition, { key: 'purchase_cycle', label: '' } as CatalogEntry, { window: { from: '2026-12-01', to: '2026-12-22' }, lines: false });
    while (!group.settled()) await group.changed();
    expect(group.facts().loadedAt).toBe(5_000);
    expect(group.status().companies[0].loadedAt).toBe(new Date(5_000).toISOString());
  });

  it('costs nothing in the design guard: it is not in the list of SAP sources', () => {
    expect(estimateLoad([{ source: 'purchase_cycle', view: 'stat', params: { measure: 'orders' } }], null, [], []).level).toBe('ok');
  });
});
