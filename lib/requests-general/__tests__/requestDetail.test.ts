import { describe, expect, it } from 'vitest';
import type { RequestFlow } from '../flowProgress';
import { arrivalOf, myOpenTask, positionOf, returnNoteOf, shortMoment, sinceText, type DetailTask } from '../requestDetail';

const now = new Date('2026-12-28T15:00:00Z');
const task = (id: number, id_status: number, id_assigned: string, extra: Partial<DetailTask> = {}): DetailTask => ({ id, task: `Paso ${id}`, id_status, id_assigned, display_order: id, is_sequential: true, ...extra });

describe('dates', () => {
  it('reads the local time as it is saved', () => {
    expect(shortMoment('2026-12-28T08:10:00.000Z', now)).toBe('hoy, 8:10');
    expect(shortMoment('2026-12-27T16:20:00.000Z', now)).toBe('ayer, 16:20');
    expect(shortMoment('2026-12-22T09:00:00.000Z', now)).toBe('22 dic');
    expect(shortMoment('2025-12-02', now)).toBe('2 dic 2025');
    expect(sinceText('2026-12-22T09:00:00.000Z', now)).toBe('desde el 22 dic');
    expect(sinceText('2026-12-28T08:10:00.000Z', now)).toBe('desde hoy, 8:10');
    expect(sinceText(null, now)).toBe('');
    expect(shortMoment(null, now)).toBe('');
    expect(shortMoment('soon', now)).toBe('');
    // 23:30 of the 27th in Bogotá is already the 28th in UTC.
    expect(shortMoment('2026-12-27T23:00:00.000Z', new Date('2026-12-28T04:30:00Z'))).toBe('hoy, 23:00');
  });
});

describe('whose turn it is', () => {
  const tasks = [task(3, 4, 'ana', { locked: true }), task(2, 1, 'ana'), task(1, 2, 'luis', { date_resolution: '2026-12-22T08:10:00.000Z' })];

  it('finds the open task of the person, never a locked or a closed one', () => {
    expect(myOpenTask(tasks, 'ana')?.id).toBe(2);
    expect(myOpenTask(tasks, 'luis')).toBeNull();
    expect(myOpenTask(tasks, null)).toBeNull();
    expect(myOpenTask([task(4, 1, '')], '')).toBeNull();
  });

  it('counts from the end of the step before, or from the creation', () => {
    expect(arrivalOf(tasks[1], tasks, '2026-12-20T09:00:00.000Z')).toBe('2026-12-22T08:10:00.000Z');
    expect(arrivalOf(tasks[2], tasks, '2026-12-20T09:00:00.000Z')).toBe('2026-12-20T09:00:00.000Z');
    expect(arrivalOf(task(2, 1, 'ana'), [task(1, 1, 'x'), task(2, 1, 'ana')], '2026-12-20')).toBeNull();
    expect(arrivalOf(task(9, 1, 'ana', { is_sequential: false }), tasks, '2026-12-20')).toBe('2026-12-20');
  });
});

describe('reason of a return', () => {
  const note = (text: string) => ({ note: text, createdBy: 'Óscar', creation_date: '2026-12-24T10:05:00.000Z' });
  it('reads the return of the owner and the rejection of an approver, the last one', () => {
    expect(returnNoteOf([note('Solicitud devuelta. Motivo: Falta el RUT.'), note('gracias')])?.reason).toBe('Falta el RUT.');
    expect(returnNoteOf([note('Solicitud devuelta. Motivo: uno'), note('Solicitud Rechazada: dos\ny tres')])?.reason).toBe('dos\ny tres');
  });
  it('does not use the reason of an earlier return', () => {
    expect(returnNoteOf([note('Solicitud devuelta. Motivo: uno'), note('Solicitud reabierta. Motivo: listo')])).toBeNull();
    expect(returnNoteOf([note('Solicitud Autorizada')])).toBeNull();
  });
});

describe('first sentence of the detail', () => {
  const step = (name: string, status: 'done' | 'current' | 'pending', assignees: string[]) => ({ key: name, name, status, assignees, doneCount: 0, totalCount: 1, sequential: true });
  const flow: RequestFlow = { steps: [step('Paso 1', 'done', []), step('Paso 2', 'current', ['Ana', 'Luis'])], total: 2, done: 1, percent: 50, currentIndex: 2, currentName: 'Paso 2' };
  const base = { statusId: 1, statusName: 'Abierto', flow, tasks: [task(1, 2, 'x', { date_resolution: '2026-12-28T08:10:00.000Z' }), task(2, 1, 'ana')], createdAt: '2026-12-20', handler: 'Marta', requester: 'Lina', turn: null, canReopen: false, returned: null, closedBy: null, closedAt: null, now };

  it('says the step, who has it and since when', () => {
    expect(positionOf(base)).toEqual({ kind: 'open', title: 'Paso 2', detail: 'Ana y 1 más, desde hoy, 8:10', steps: { done: 1, total: 2 } });
  });
  it('says what the person has to do', () => {
    expect(positionOf({ ...base, turn: { kind: 'authorize', since: '2026-12-28T08:10:00.000Z' } })).toMatchObject({ kind: 'mine', title: 'Le toca autorizar', detail: 'Desde hoy, 8:10 · Pide Lina' });
    expect(positionOf({ ...base, turn: { kind: 'task', name: 'Paso 2', since: null } })).toMatchObject({ title: 'Le toca: Paso 2', detail: 'Pide Lina' });
  });
  it('without a flow says only who handles it', () => {
    expect(positionOf({ ...base, flow: undefined })).toMatchObject({ title: 'Abierto', detail: 'La atiende Marta', steps: null });
    expect(positionOf({ ...base, flow: undefined, handler: null })).toMatchObject({ detail: '' });
  });
  it('the state of the request goes before a turn', () => {
    const turn = { kind: 'task' as const, name: 'Paso 2', since: null };
    expect(positionOf({ ...base, turn, statusId: 7, canReopen: true })).toMatchObject({ kind: 'returned', title: 'Devuelta: corrija y reabra', detail: '' });
    expect(positionOf({ ...base, turn, statusId: 7 }).title).toBe('Devuelta para corregir');
    expect(positionOf({ ...base, turn, statusId: 2, closedBy: 'Ana', closedAt: '2026-12-26T15:40:00.000Z' })).toMatchObject({ kind: 'done', title: 'Resuelta', detail: 'Ana, 26 dic' });
    expect(positionOf({ ...base, statusId: 3 }).title).toBe('Cancelada');
  });
});
