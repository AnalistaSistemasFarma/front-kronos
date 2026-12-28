import { describe, expect, it } from 'vitest';
import { EMPTY_LIST_FILTERS } from '../listFilters';
import { buildRequestFlow } from '../flowProgress';
import { exactIdOf, groupRequests, phoneFilterCount, progressLine, rowMarkOf, withPhoneState } from '../phoneList';

const request = (id: number, id_status_case: number, status: string) => ({ id, id_status_case, status });
const task = (id: number, idStatus: number | null, assigned: string | null = null) => ({ idTask: id, task: `Paso ${id}`, displayOrder: id, idStatus, assigned });
const template = [1, 2, 3].map((id) => ({ id, task: `Paso ${id}`, displayOrder: id, isSequential: true }));

describe('phone groups', () => {
  it('puts every real state in one group and keeps the order', () => {
    const groups = groupRequests([
      request(9, 1, 'Abierto'),
      request(8, 7, 'Devuelta'),
      request(7, 2, 'Resuelto'),
      request(6, 3, 'Cancelado'),
      request(5, 6, 'En Borrador'),
      request(4, 1, 'Abierto'),
    ]);
    expect(groups.attention.map((r) => r.id)).toEqual([8]);
    expect(groups.progress.map((r) => r.id)).toEqual([9, 5, 4]);
    expect(groups.closed.map((r) => r.id)).toEqual([7, 6]);
  });
});

describe('row texts', () => {
  const open = { id_status_case: 1, status: 'Abierto', user: 'Lina Prado' };

  it('shows the steps only for open requests with a flow', () => {
    const flow = buildRequestFlow(template, [task(1, 2), task(2, 1, 'Iris Vela')]);
    expect(rowMarkOf(open, flow)).toEqual({ kind: 'steps', done: 1, total: 3 });
    expect(rowMarkOf(open, undefined)).toEqual({ kind: 'unknown' });
    expect(rowMarkOf(open, buildRequestFlow([], []))).toEqual({ kind: 'unknown' });
    expect(rowMarkOf({ id_status_case: 7, status: 'Devuelta' }, flow)).toEqual({ kind: 'returned' });
  });

  it('names the current step and who has it, and never invents a person', () => {
    expect(progressLine(open, buildRequestFlow(template, [task(1, 2), task(2, 1, 'Iris Vela'), task(2, 4, 'Óscar Mena')]))).toBe('Paso 2 · Iris Vela y 1 más');
    expect(progressLine(open, buildRequestFlow(template, [task(1, 4)]))).toBe('Paso 1');
    expect(progressLine(open, undefined)).toBe('Lina Prado');
    expect(progressLine({ user: null }, undefined)).toBe('Abierta');
  });
});

describe('search and filters', () => {
  it('reads an exact number only with #', () => {
    expect(exactIdOf(' #4806 ')).toBe('4806');
    expect(exactIdOf('4806')).toBeNull();
    expect(exactIdOf('#AU')).toBeNull();
  });

  it('counts the state once and drops the exact state', () => {
    expect(phoneFilterCount(EMPTY_LIST_FILTERS)).toBe(0);
    expect(phoneFilterCount({ ...EMPTY_LIST_FILTERS, status: 'pending', state: '1', company: '3' })).toBe(2);
    expect(withPhoneState({ ...EMPTY_LIST_FILTERS, state: '1' }, 'all')).toEqual(EMPTY_LIST_FILTERS);
  });
});
