import { describe, expect, it } from 'vitest';
import type { ResolvedBlock } from '../interactive';
import type { SourceStatus } from '../loading/page-facts';
import { applyEvent, blockNotes, dataTime, loadSummary, splitLines, type DashboardView, type StreamMessage } from '../stream';

const NOW = Date.parse('2026-12-22T15:00:00Z'); // 10:00 a. m. in Colombia
const block = (id: number, specKey: string): ResolvedBlock => ({ id, specKey, view: 'stat', source: 's', applied: [], ignored: [], truncated: false });
const layout = (keys: string[]): StreamMessage => ({
  type: 'layout',
  layout: { kind: 'stack', direction: 'column', children: [] },
  blocks: keys.map((specKey, id) => ({ id, specKey, view: 'stat', source: 's' })),
  slicers: [{ kind: 'values', dimension: 'company', label: 'Empresa', values: [], pending: true }],
});

describe('stream of a dashboard', () => {
  it('joins lines cut between chunks', () => {
    const a = splitLines('', '{"type":"ping"}\n{"type":"do');
    expect(a.messages).toEqual([{ type: 'ping' }]);
    expect(splitLines(a.rest, 'ne","refreshedAt":"x"}\n')).toEqual({ messages: [{ type: 'done', refreshedAt: 'x' }], rest: '' });
  });

  it('a new query keeps the old content, marked, until the new one arrives; changed blocks start empty', () => {
    const steps: StreamMessage[] = [
      layout(['k0', 'k1']),
      { type: 'block', block: block(0, 'k0') },
      { type: 'block', block: block(1, 'k1') },
      { type: 'slicers', slicers: [{ kind: 'values', dimension: 'company', label: 'Empresa', values: ['Ryan'] }] },
    ];
    let view = steps.reduce<DashboardView | null>(applyEvent, null)!;
    expect(view.outdated.size).toBe(0);
    view = applyEvent(view, layout(['k0', 'other']))!;
    expect([...view.blocks.keys()]).toEqual([0]);
    expect([...view.outdated]).toEqual([0]);
    expect(view.slicers[0].values).toEqual(['Ryan']); // the list does not blink
    view = applyEvent(view, { type: 'block', block: block(0, 'k0') })!;
    expect(view.outdated.size).toBe(0);
  });

  it('says the time of the data in Colombia', () => {
    expect(dataTime('2026-12-22T13:05:00Z', NOW)).toBe('de las 8:05 a. m.');
    expect(dataTime('2026-12-22T06:20:00Z', NOW)).toBe('de la 1:20 a. m.');
    expect(dataTime('2026-12-21T22:40:00Z', NOW)).toBe('del 21 dic, 5:40 p. m.');
  });

  it('names who is loading, who failed and whose data is old, only for the blocks that use them', () => {
    const sources: SourceStatus[] = [
      {
        id: 'g',
        source: 's',
        label: 'Órdenes',
        blocks: [0],
        companies: [
          { id: 1, name: 'Farma', state: 'ready', loadedAt: '2026-12-22T14:59:00Z' },
          { id: 2, name: 'Ryan', state: 'loading' },
          { id: 3, name: 'Kelab', state: 'failed', message: 'SAP no respondió a tiempo' },
          { id: 6, name: 'Meditrack', state: 'failed', message: 'SAP no respondió a tiempo', loadedAt: '2026-12-22T13:05:00Z' },
        ],
      },
    ];
    expect(blockNotes(0, sources, true, NOW)).toEqual([
      { tone: 'loading', text: 'Resultado parcial: falta cargar Ryan.' },
      { tone: 'warning', text: 'Sin datos de Kelab: SAP no respondió a tiempo.' },
      { tone: 'warning', text: 'No se actualizó Meditrack: SAP no respondió a tiempo. Se muestran sus datos de las 8:05 a. m.' },
    ]);
    expect(blockNotes(0, sources, false, NOW)[0].text).toBe('Cargando Ryan…');
    expect(blockNotes(1, sources, true, NOW)).toEqual([]);
    expect(loadSummary(sources)).toEqual({ asOf: '2026-12-22T13:05:00Z', done: 3, total: 4, failed: 2 });
  });
});
