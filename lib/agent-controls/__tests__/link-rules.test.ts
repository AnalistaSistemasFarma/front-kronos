import { describe, expect, it } from 'vitest';
import { validateLink, type LinkTarget } from '../link-rules';
import { validateReport } from '../report';
import contract from './contract.json';

const now = new Date('2027-01-15T12:00:00Z');
const targets: LinkTarget[] = [{ code: 'second', name: 'Second', areas: [{ id: 'erp', label: 'ERP' }, { id: 'mail', label: 'Mail' }], companies: ['OLP'] }, { code: 'first', name: 'First', areas: [{ id: 'erp', label: 'ERP' }], companies: [] }];
const link = (change: object = {}) => validateLink('first', targets, { to: 'second', areas: ['erp'], companies: ['OLP'], mode: 'query', maxPerDay: 5, reason: 'Prueba', endsAt: '2027-02-01T00:00:00Z', ...change }, now);

describe('links between agents', () => {
  it('accepts what the other agent offers', () => {
    expect(link()).toMatchObject({ value: { to: 'second', areas: ['erp'], companies: ['OLP'], mode: 'query' } });
    expect(link({ companies: [] })).toHaveProperty('value');
  });

  it.each([
    [{ to: 'first' }], [{ to: 'third' }], [{ areas: [] }], [{ areas: ['mail'] }], [{ areas: ['other'] }], [{ companies: ['GSS'] }], [{ mode: 'all' }], [{ maxPerDay: 0 }], [{ maxPerDay: 1001 }],
    [{ reason: '' }], [{ endsAt: null }], [{ endsAt: '2027-01-01T00:00:00Z' }], [{ endsAt: '2029-01-01T00:00:00Z' }],
  ])('rejects %o', (change) => {
    expect(link(change)).toHaveProperty('error');
  });

  it('accepts only counts from the runtime', () => {
    const report = { appliedRevision: 1, catalog: contract.catalog, usage: {}, blocks: [] };
    expect(validateReport({ ...report, linkCalls: [{ day: '2027-01-15', link: 1, answered: 2, refused: 0 }] })).not.toBeNull();
    expect(validateReport({ ...report, linkCalls: [{ day: '2027-01-15', link: 1, answered: 'text', refused: 0 }] })).toBeNull();
  });
});
