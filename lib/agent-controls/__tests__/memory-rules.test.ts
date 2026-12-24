import { describe, expect, it } from 'vitest';
import { topicCode, validateLoan, validateSpace } from '../memory-rules';
import { validateReport } from '../report';
import contract from './contract.json';

const now = new Date('2027-01-15T12:00:00Z');
const loan = (change: object = {}) => validateLoan('first', { borrower: 'second', topics: ['Cierre Mensual'], access: 'read', reason: 'Cierre', endsAt: '2027-02-01T00:00:00Z', ...change }, now);

describe('shared memory form', () => {
  it('turns a topic into the form of the runtime', () => {
    expect(topicCode('  Cierre: Número 1 ')).toBe('cierre-numero-1');
    expect(loan()).toMatchObject({ value: { owner: 'first', topics: ['cierre-mensual'], endsAt: '2027-02-01T00:00:00.000Z' } });
  });

  it.each([
    [{ borrower: 'first' }, /agente/], [{ borrower: '' }, /agente/], [{ topics: [] }, /temas/], [{ topics: ['*'] }, /temas/], [{ topics: 'x' }, /temas/],
    [{ access: 'all' }, /leer/], [{ reason: ' ' }, /motivo/], [{ endsAt: null }, /fecha/], [{ endsAt: '2027-01-01T00:00:00Z' }, /posterior/], [{ endsAt: '2029-01-01T00:00:00Z' }, /un año/],
  ])('rejects %o', (change, message) => {
    expect(loan(change)).toMatchObject({ error: expect.stringMatching(message) });
  });

  it('names a space', () => {
    expect(validateSpace({ name: 'Equipo de Tecnología', kind: 'team' })).toEqual({ value: { code: 'equipo-de-tecnologia', name: 'Equipo de Tecnología', kind: 'team' } });
    expect(validateSpace({ name: '', kind: 'team' })).toHaveProperty('error');
    expect(validateSpace({ name: 'X1', kind: 'all' })).toHaveProperty('error');
  });

  it('accepts only counts from the runtime', () => {
    const report = { appliedRevision: 1, catalog: contract.catalog, usage: {}, blocks: [] };
    expect(validateReport({ ...report, memoryReads: [{ day: '2027-01-15', place: 'agent:first', reads: 2 }] })).not.toBeNull();
    expect(validateReport({ ...report, memoryReads: [{ day: '2027-01-15', place: 'agent:first', reads: 0 }] })).toBeNull();
    expect(validateReport({ ...report, catalog: { ...contract.catalog, memory_topics: [{ topic: 'a1', notes: 'x' }] } })).toBeNull();
  });
});
