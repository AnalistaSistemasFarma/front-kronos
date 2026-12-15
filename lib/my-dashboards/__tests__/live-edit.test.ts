import { describe, expect, it } from 'vitest';
import { blockSpecKey, canRestoreVersion, changedBlockIds, changedChipText, previousVersion, versionChanged, type VersionInfo } from '../live';
import { countUpText, formatFigure, parseEsCoFigure } from '../count-up';
import { clampDockWidth, clampSheetFraction, pickDockAgent, readStoredDockWidth, storeDockValue, DOCK_DEFAULT_WIDTH } from '../dock';
import { pageVersionInfo, pageVersions, restorePageVersion, type MyDashboardsDeps } from '../service';
import { dashboardContextLine, splitPageContext, withPageContext } from '../../chat/page-context';
import type { AuditEvent } from '../resolve';
import type { PageVersionRow, StoredPage } from '../db';
import type { Viewer } from '../types';

/** "Editar con IA" (2026-12-10): live update, highlight diff, undo and count-up. */

const v = (id: number | null, version: number | null, agent: string | null = null): VersionInfo => ({
  currentVersionId: id,
  version,
  createdByAgent: agent,
  createdAt: '2026-12-10T10:00:00Z',
});

describe('version polling diff', () => {
  it('the first read only sets the baseline', () => {
    expect(versionChanged(null, v(3, 2))).toBe(false);
  });
  it('same current version = no change', () => {
    expect(versionChanged(v(3, 2), v(3, 2))).toBe(false);
  });
  it('a new version (agent save) is a change', () => {
    expect(versionChanged(v(3, 2), v(4, 3, 'horus'))).toBe(true);
  });
  it('an undo (back to an older id) is also a change', () => {
    expect(versionChanged(v(4, 3), v(3, 2))).toBe(true);
  });
  it('a failed read never triggers a change', () => {
    expect(versionChanged(v(4, 3), null)).toBe(false);
  });
});

describe('block highlight diff by block key', () => {
  const kpi = { view: 'stat' as const, source: 'olp_sales_summary', params: { measure: 'net_sales', sparkline: true }, title: 'Venta neta' };
  const chart = { view: 'chart' as const, source: 'olp_sales_summary', params: { groupBy: 'zone' }, title: 'Por zona', chartType: 'bar' as const };
  const table = { view: 'table' as const, source: 'olp_sales_summary', params: { groupBy: 'customer', limit: 10 }, title: 'Clientes' };

  it('the key ignores param order but not param values', () => {
    expect(blockSpecKey({ ...kpi, params: { sparkline: true, measure: 'net_sales' } })).toBe(blockSpecKey(kpi));
    expect(blockSpecKey({ ...chart, chartType: 'line' })).not.toBe(blockSpecKey(chart));
    expect(blockSpecKey({ ...table, title: 'Top clientes' })).not.toBe(blockSpecKey(table));
  });

  it('only the edited block is highlighted', () => {
    const before = [kpi, chart, table].map((n, id) => ({ id, specKey: blockSpecKey(n) }));
    const after = [kpi, { ...chart, chartType: 'barH' as const }, table].map((n, id) => ({ id, specKey: blockSpecKey(n) }));
    expect(changedBlockIds(before, after)).toEqual([1]);
  });

  it('a block inserted at the top does not mark the shifted blocks', () => {
    const before = [kpi, chart].map((n, id) => ({ id, specKey: blockSpecKey(n) }));
    const after = [table, kpi, chart].map((n, id) => ({ id, specKey: blockSpecKey(n) }));
    expect(changedBlockIds(before, after)).toEqual([0]);
  });

  it('duplicated blocks are matched one to one', () => {
    const before = [{ id: 0, specKey: blockSpecKey(kpi) }];
    const after = [kpi, kpi].map((n, id) => ({ id, specKey: blockSpecKey(n) }));
    expect(changedBlockIds(before, after)).toEqual([1]);
  });

  it('without a previous version nothing glows; removed blocks are not reported', () => {
    expect(changedBlockIds(null, [{ id: 0, specKey: 'x' }])).toEqual([]);
    expect(changedBlockIds([{ id: 0, specKey: 'a' }, { id: 1, specKey: 'b' }], [{ id: 0, specKey: 'a' }])).toEqual([]);
  });

  it('chip text names the agent', () => {
    expect(changedChipText('Orus')).toBe('Orus acaba de cambiar esto');
    expect(changedChipText(null)).toBe('Este bloque acaba de cambiar');
  });
});

describe('previous version', () => {
  const rows = [
    { idVersion: 9, version: 4 },
    { idVersion: 7, version: 3 },
    { idVersion: 3, version: 2 },
    { idVersion: 1, version: 1 },
  ];
  it('is the version right before the current one', () => {
    expect(previousVersion(rows, 9)?.idVersion).toBe(7);
    expect(previousVersion(rows, 7)?.idVersion).toBe(3);
  });
  it('after an undo the current can be in the middle', () => {
    expect(previousVersion(rows, 3)?.idVersion).toBe(1);
  });
  it('none for the first version or an unknown current', () => {
    expect(previousVersion(rows, 1)).toBeNull();
    expect(previousVersion(rows, 99)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Undo permission (service with fakes)
// ---------------------------------------------------------------------------

const owner: Viewer = { userId: 'u-nico', email: 'nicolas.rivera@gsslatam.com', role: 'admin', companyIds: [8, 3] };
const grantee: Viewer = { userId: 'u-neider', email: 'neider@onelatampharma.com', role: 'user', companyIds: [3] };

function deps(over: Partial<MyDashboardsDeps> = {}) {
  const events: AuditEvent[] = [];
  const setCalls: Array<[number, number]> = [];
  let current = 9;
  const versions: PageVersionRow[] = [
    { idVersion: 9, version: 3, createdAt: '2026-12-10T12:00:00Z', createdByName: 'Nicolás', createdByAgent: 'horus' },
    { idVersion: 3, version: 2, createdAt: '2026-12-10T11:00:00Z', createdByName: 'Nicolás', createdByAgent: null },
    { idVersion: 2, version: 1, createdAt: '2026-12-10T10:00:00Z', createdByName: 'Nicolás', createdByAgent: 'horus' },
  ];
  const page = { id: 2, title: 'Ventas OLP (piloto)', ownerUserId: 'u-nico', status: 'active', authorAgentCode: 'horus', spec: '', version: 3, updatedAt: '' } as StoredPage;
  const d = {
    hasMenuAccess: async () => true,
    getPage: async (id: number) => (id === 2 ? page : null),
    canViewPage: async (p: StoredPage, userId: string) => p.ownerUserId === userId || userId === 'u-neider',
    countRecentEvents: async () => 0,
    logEvent: async (e: AuditEvent) => void events.push(e),
    getCurrentVersionInfo: async () => {
      const row = versions.find((x) => x.idVersion === current)!;
      return { currentVersionId: current, version: row.version, createdByAgent: row.createdByAgent, createdAt: row.createdAt };
    },
    listPageVersions: async () => versions,
    setCurrentVersion: async (pageId: number, idVersion: number) => {
      setCalls.push([pageId, idVersion]);
      current = idVersion;
      return true;
    },
    ...over,
  } as unknown as MyDashboardsDeps;
  return { d, events, setCalls };
}

describe('undo permission', () => {
  it('the owner undoes: current goes to the previous version and it is audited', async () => {
    const { d, events, setCalls } = deps();
    await expect(restorePageVersion(d, owner, 2, 'previous')).resolves.toEqual({ idVersion: 3, version: 2 });
    expect(setCalls).toEqual([[2, 3]]);
    expect(events).toEqual([expect.objectContaining({ event: 'save', pageId: 2, viewerUserId: 'u-nico', detail: 'restore v3 -> v2 (undo)' })]);
  });

  it('a person the page is shared with cannot undo (403, audited as denied, nothing changes)', async () => {
    const { d, events, setCalls } = deps();
    await expect(restorePageVersion(d, grantee, 2, 'previous')).rejects.toMatchObject({ status: 403 });
    expect(setCalls).toEqual([]);
    expect(events[0]).toMatchObject({ event: 'denied', detail: 'restore version' });
  });

  it('an archived page cannot be restored even by its owner', async () => {
    const { d } = deps({ getPage: async () => ({ id: 2, title: 'x', ownerUserId: 'u-nico', status: 'archived', authorAgentCode: null, spec: '', version: 1, updatedAt: '' }) as StoredPage });
    await expect(restorePageVersion(d, owner, 2, 'previous')).rejects.toMatchObject({ status: 403 });
  });

  it('restoring a version of another page is refused', async () => {
    const { d, setCalls } = deps();
    await expect(restorePageVersion(d, owner, 2, 12345)).rejects.toMatchObject({ status: 404 });
    expect(setCalls).toEqual([]);
  });

  it('nothing before the first version', async () => {
    const { d } = deps();
    await restorePageVersion(d, owner, 2, 2);
    await expect(restorePageVersion(d, owner, 2, 'previous')).rejects.toMatchObject({ status: 409 });
  });

  it('rate limited like saves', async () => {
    const { d } = deps({ countRecentEvents: async () => 10 });
    await expect(restorePageVersion(d, owner, 2, 'previous')).rejects.toMatchObject({ status: 429 });
  });

  it('history: the owner sees every version; a grantee only the current one', async () => {
    const { d } = deps();
    const mine = await pageVersions(d, owner, 2);
    expect(mine).toMatchObject({ isOwner: true, canUndo: true });
    expect(mine.versions).toHaveLength(3);
    const theirs = await pageVersions(d, grantee, 2);
    expect(theirs).toMatchObject({ isOwner: false, canUndo: false, versions: [] });
    await expect(pageVersionInfo(d, grantee, 2)).resolves.toMatchObject({ currentVersionId: 9, createdByAgent: 'horus' });
  });

  it('polling needs access to the page', async () => {
    const { d } = deps();
    const stranger: Viewer = { userId: 'u-x', email: 'x@x.com', role: 'user', companyIds: [] };
    await expect(pageVersionInfo(d, stranger, 2)).rejects.toMatchObject({ status: 403 });
  });

  it('canRestoreVersion', () => {
    expect(canRestoreVersion({ ownerUserId: 'a', status: 'active' }, 'a')).toBe(true);
    expect(canRestoreVersion({ ownerUserId: 'a', status: 'active' }, 'b')).toBe(false);
    expect(canRestoreVersion(null, 'a')).toBe(false);
  });
});

describe('count-up formatting (es-CO)', () => {
  it('parses currency, plain numbers, decimals and percentages', () => {
    expect(parseEsCoFigure('$ 42.123.357.305')).toEqual({ prefix: '$ ', value: 42123357305, decimals: 0, suffix: '' });
    expect(parseEsCoFigure('4.164')).toEqual({ prefix: '', value: 4164, decimals: 0, suffix: '' });
    expect(parseEsCoFigure('12,5 %')).toEqual({ prefix: '', value: 12.5, decimals: 1, suffix: ' %' });
    expect(parseEsCoFigure('-$ 1.200')).toEqual({ prefix: '$ ', value: -1200, decimals: 0, suffix: '' });
    expect(parseEsCoFigure('3 días')).toEqual({ prefix: '', value: 3, decimals: 0, suffix: ' días' });
  });

  it('rejects texts without a number or with a non es-CO grouping', () => {
    expect(parseEsCoFigure('-')).toBeNull();
    expect(parseEsCoFigure('Sin datos')).toBeNull();
    expect(parseEsCoFigure('1.5')).toBeNull();
  });

  it('formats intermediate values with es-CO grouping (4 digits grouped too)', () => {
    const fig = parseEsCoFigure('$ 4.000')!;
    expect(formatFigure(fig, 1234.4)).toBe('$ 1.234');
    expect(formatFigure(fig, -1234)).toBe('-$ 1.234');
    expect(formatFigure(parseEsCoFigure('12,5 %')!, 7.25)).toBe('7,3 %');
  });

  it('counts from the old to the new value and ends exactly on the new text', () => {
    expect(countUpText('$ 1.000', '$ 2.000', 0)).toBe('$ 1.000');
    const mid = countUpText('$ 1.000', '$ 2.000', 0.5);
    expect(mid).toMatch(/^\$ 1\.\d{3}$/);
    expect(countUpText('$ 1.000', '$ 2.000', 1)).toBe('$ 2.000');
    // Counting down works too.
    expect(countUpText('4.164', '859', 0.5)).toMatch(/^[\d.]+$/);
  });

  it('jumps when the shapes differ', () => {
    expect(countUpText('12 %', '$ 5', 0.5)).toBe('$ 5');
    expect(countUpText('-', '$ 5', 0.5)).toBe('$ 5');
  });
});

describe('docked chat sizing and page context', () => {
  it('width stays within 320–640 and leaves room for the dashboard', () => {
    expect(clampDockWidth(100, 1600)).toBe(320);
    expect(clampDockWidth(900, 1600)).toBe(640);
    expect(clampDockWidth(500, 1600)).toBe(500);
    expect(clampDockWidth(600, 800)).toBe(440);
    expect(clampDockWidth(NaN, 1600)).toBe(DOCK_DEFAULT_WIDTH);
    expect(clampSheetFraction(0.1)).toBe(0.3);
    expect(clampSheetFraction(1)).toBe(0.9);
  });

  it('storage failures never break the panel', () => {
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readStoredDockWidth(throwing)).toBe(DOCK_DEFAULT_WIDTH);
    expect(() => storeDockValue(throwing, 'k', 'v')).not.toThrow();
    expect(readStoredDockWidth({ getItem: () => '512' })).toBe(512);
  });

  it('default assistant: remembered, else Orus (horus), else the first', () => {
    const agents = [{ code: 'zoe' }, { code: 'horus' }];
    expect(pickDockAgent(agents, 'zoe')?.code).toBe('zoe');
    expect(pickDockAgent(agents, null)?.code).toBe('horus');
    expect(pickDockAgent([{ code: 'zoe' }], 'gone')?.code).toBe('zoe');
    expect(pickDockAgent([], null)).toBeNull();
  });

  it('the context line rides at the end of the message and the bubble hides it', () => {
    const line = dashboardContextLine({ pageId: 2, title: 'Ventas OLP (piloto)', version: 3 });
    expect(line).toContain('tablero #2 "Ventas OLP (piloto)", versión 3');
    expect(line).toContain('dashboard_save (pageId 2)');
    const body = withPageContext('Cambia el gráfico de zona a barras horizontales', line);
    expect(body.endsWith(line)).toBe(true);
    expect(splitPageContext(body)).toEqual({ text: 'Cambia el gráfico de zona a barras horizontales', pageId: 2 });
    // Not added twice, not added to empty bodies.
    expect(withPageContext(body, line)).toBe(body);
    expect(withPageContext('   ', line)).toBe('   ');
    // A line in the middle of a text is not hidden.
    expect(splitPageContext(`${line}\notra cosa`).pageId).toBeNull();
    // Titles cannot break the line.
    expect(dashboardContextLine({ pageId: 1, title: 'a\n]b"c', version: null })).not.toMatch(/\n/);
  });
});
