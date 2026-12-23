import { describe, expect, it } from 'vitest';
import { filterFlows, groupBlocks, toFlowOptions } from '../../../components/request-general/process-block/ProcessBlockPanel';

const rows = [
  { id: 10, process: 'Solicitud de Pago', category: 'Tesorería', company: 'ONELATAMPHARMA' },
  { id: 250, process: 'Solicitud de Pago', category: 'Tesorería', company: 'FARMALOGICA S.A.' },
  { id: 250, process: 'Solicitud de Pago', category: 'Tesorería', company: 'FARMALOGICA S.A.' },
  { id: 7, process: 'Vacaciones', category: 'Gestión Humana', company: 'GSS' },
];

describe('block panel', () => {
  const flows = toFlowOptions(rows);
  it('shows each process once', () => {
    expect(flows.map((f) => f.id)).toEqual([250, 10, 7]);
  });
  it('searches by process, category or company without accents', () => {
    expect(filterFlows(flows, 'pago tesoreria').map((f) => f.id)).toEqual([250, 10]);
    expect(filterFlows(flows, 'farmalógica').map((f) => f.id)).toEqual([250]);
    expect(filterFlows(flows, ' ')).toHaveLength(3);
  });
  it('groups the blocks saved together', () => {
    const block = { reason: 'Cierre', startsAt: '2026-12-24T05:00:00.000Z', endsAt: '2027-01-12T05:00:00.000Z', active: false };
    const groups = groupBlocks([{ idProcess: 10, ...block }, { idProcess: 250, ...block }, { idProcess: 7, ...block }], flows);
    expect(groups.map((g) => g.flows.length)).toEqual([2, 1]);
  });
});
