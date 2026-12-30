import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../mssqlPool', () => {
  const type = Object.assign(() => 'TYPE', { toString: () => 'TYPE' });
  return { sql: new Proxy({}, { get: (_t, key) => (key === 'MAX' ? -1 : type) }) };
});
import { createBallotToken, createNominationToken, verifyBallotToken, verifyNominationToken } from '../ballotToken';
import { changeStatus, createNomination, ElectionsUnavailableError, type NominationRow } from '../db';
import { groupNominations, parseNominationFields } from '../nominations';
import { ELECTION_STATUS } from '../constants';

// SST committee elections, nominations stage (2026-12-22): one nomination per worker, themselves or a
// colleague by name and area; SST reviews them grouped by person.

const SECRET = 'test-secret';

describe('nomination permission', () => {
  it('a permission to nominate never works to vote, and vice versa', () => {
    const nominate = createNominationToken(SECRET, 7, 42);
    const vote = createBallotToken(SECRET, 7, 42);
    expect(verifyNominationToken(SECRET, nominate, 7)).toEqual({ electionId: 7, voterId: 42 });
    expect(verifyBallotToken(SECRET, nominate, 7)).toBeNull();
    expect(verifyNominationToken(SECRET, vote, 7)).toBeNull();
    expect(verifyNominationToken(SECRET, nominate, 8)).toBeNull();
  });
});

describe('nomination form', () => {
  it('accepts a self nomination with an optional e-mail', () => {
    expect(parseNominationFields({ kind: 'self' })).toEqual({ value: { kind: 'self', contactEmail: null } });
    expect(parseNominationFields({ kind: 'self', email: ' Ana@Empresa.com ' })).toEqual({ value: { kind: 'self', contactEmail: 'ana@empresa.com' } });
    expect(parseNominationFields({ kind: 'self', email: 'ana@' })).toEqual({ error: 'El correo no es válido.' });
  });

  it('asks for the name and the area of the colleague', () => {
    expect(parseNominationFields({ kind: 'other', nomineeName: '  Luis   Gómez ', nomineeArea: 'Calidad' })).toEqual({
      value: { kind: 'other', nomineeName: 'Luis Gómez', nomineeArea: 'Calidad', contactEmail: null },
    });
    expect('error' in parseNominationFields({ kind: 'other', nomineeName: 'Luis', nomineeArea: 'Calidad' })).toBe(true);
    expect('error' in parseNominationFields({ kind: 'other', nomineeName: 'Luis Gómez', nomineeArea: ' ' })).toBe(true);
    expect('error' in parseNominationFields({ kind: 'both' })).toBe(true);
  });
});

function row(id: number, over: Partial<NominationRow>): NominationRow {
  return { id, kind: 'other', nomineeName: '', nomineeArea: null, nomineeVoterId: null, contactEmail: null, review: 'pending', candidateId: null, createdAt: '2026-12-22T15:00:00.000Z', ...over };
}

describe('nominations grouped by person', () => {
  const voters = [
    { id: 1, fullName: 'ANA MARÍA PÉREZ GÓMEZ', area: 'Producción' },
    { id: 2, fullName: 'LUIS GÓMEZ RUIZ', area: 'Calidad' },
    { id: 3, fullName: 'LUIS GÓMEZ SANTOS', area: 'Bodega' },
  ];

  it('joins a self nomination with the colleagues who wrote the name in other ways', () => {
    const groups = groupNominations(
      [
        row(10, { kind: 'self', nomineeName: 'ANA MARÍA PÉREZ GÓMEZ', nomineeArea: 'Producción', nomineeVoterId: 1, contactEmail: 'ana@empresa.com' }),
        row(11, { nomineeName: 'Ana Pérez', nomineeArea: 'producción' }),
        row(12, { nomineeName: 'ana maria perez', nomineeArea: 'Planta' }),
      ],
      voters
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      key: 'v:1',
      name: 'ANA MARÍA PÉREZ GÓMEZ',
      area: 'Producción',
      inList: true,
      selfNominated: true,
      count: 3,
      ids: [10, 11, 12],
      contactEmails: ['ana@empresa.com'],
      typedNames: ['Ana Pérez', 'ana maria perez'],
      review: 'pending',
    });
  });

  it('flags a name that matches several people and one that is not in the list', () => {
    const groups = groupNominations(
      [row(20, { nomineeName: 'Luis Gómez', nomineeArea: 'Calidad' }), row(21, { nomineeName: 'Gómez Luis', nomineeArea: 'Calidad' }), row(22, { nomineeName: 'Pedro Ramírez', nomineeArea: 'Ventas' })],
      voters
    );
    const luis = groups.find((g) => g.name === 'Luis Gómez')!;
    expect(luis).toMatchObject({ inList: false, ambiguous: true, count: 2, ids: [20, 21] });
    expect(groups.find((g) => g.name === 'Pedro Ramírez')).toMatchObject({ inList: false, ambiguous: false, count: 1 });
  });

  it('never exposes the e-mail of who nominated a colleague', () => {
    const [g] = groupNominations([row(30, { nomineeName: 'Luis Gómez Ruiz', nomineeArea: 'Calidad', contactEmail: 'quien.postula@empresa.com' })], voters);
    expect(g.contactEmails).toEqual([]);
    expect(JSON.stringify(g)).not.toContain('quien.postula');
  });

  it('shows the pending first, then the most nominated, and keeps the review of the group', () => {
    const groups = groupNominations(
      [
        row(40, { nomineeName: 'Pedro Ramírez', review: 'rejected' }),
        row(41, { nomineeName: 'Luis Gómez Ruiz' }),
        row(42, { nomineeName: 'Ana Pérez' }),
        row(43, { nomineeName: 'Ana Pérez Gómez' }),
        row(44, { nomineeName: 'Marta Díaz', review: 'accepted', candidateId: 9 }),
      ],
      voters
    );
    expect(groups.map((g) => [g.name, g.review])).toEqual([
      ['ANA MARÍA PÉREZ GÓMEZ', 'pending'],
      ['LUIS GÓMEZ RUIZ', 'pending'],
      ['Marta Díaz', 'accepted'],
      ['Pedro Ramírez', 'rejected'],
    ]);
    expect(groups[2].candidateId).toBe(9);
  });
});

describe('storing a nomination', () => {
  function fakePool(result: { recordset?: unknown[]; error?: number }, existing: unknown[] = []) {
    const queries: { sql: string; inputs: Record<string, unknown> }[] = [];
    const request = () => {
      const inputs: Record<string, unknown> = {};
      const r = {
        input: (name: string, _type: unknown, value: unknown) => {
          inputs[name] = value;
          return r;
        },
        query: vi.fn(async (text: string) => {
          queries.push({ sql: text, inputs: { ...inputs } });
          if (text.includes('INSERT INTO sst_election_nomination')) {
            if (result.error) throw Object.assign(new Error('sql'), { number: result.error });
            return { rowsAffected: [result.recordset?.length ?? 0], recordset: result.recordset ?? [] };
          }
          return { rowsAffected: [existing.length], recordset: existing };
        }),
      };
      return r;
    };
    return { pool: { request } as never, queries };
  }

  it('a self nomination takes the name and area from the voter list, only while nominations are open', async () => {
    const { pool, queries } = fakePool({ recordset: [{ nominee_name: 'ANA MARÍA PÉREZ GÓMEZ', created_at: new Date('2026-12-22T15:00:00Z') }] });
    const r = await createNomination(pool, 7, 42, { kind: 'self', contactEmail: null });
    expect(r).toEqual({ ok: true, nomineeName: 'ANA MARÍA PÉREZ GÓMEZ', createdAt: '2026-12-22T15:00:00.000Z' });
    const insert = queries[0];
    expect(insert.inputs).toMatchObject({ id: 7, vid: 42, kind: 'self', name: null, area: null });
    expect(insert.sql).toMatch(/CASE WHEN @kind = 'self' THEN v\.full_name ELSE @name END/);
    expect(insert.sql).toMatch(/e\.status = 'nominations'/);
    expect(insert.sql).toMatch(/NOT EXISTS \(SELECT 1 FROM sst_election_nomination/);
  });

  it('refuses a second nomination of the same person, also when two arrive at once', async () => {
    const again = fakePool({ recordset: [] }, [{ kind: 'other', nominee_name: 'Luis Gómez', created_at: new Date() }]);
    expect(await createNomination(again.pool, 7, 42, { kind: 'other', nomineeName: 'Ana Pérez', nomineeArea: 'Planta', contactEmail: null })).toEqual({ ok: false, reason: 'already' });
    const race = fakePool({ error: 2627 });
    expect(await createNomination(race.pool, 7, 42, { kind: 'self', contactEmail: null })).toEqual({ ok: false, reason: 'already' });
    const closed = fakePool({ recordset: [] });
    expect(await createNomination(closed.pool, 7, 42, { kind: 'self', contactEmail: null })).toEqual({ ok: false, reason: 'closed' });
  });

  it('explains that the nominations script is missing', async () => {
    const missing = fakePool({ error: 208 });
    await expect(createNomination(missing.pool, 7, 42, { kind: 'self', contactEmail: null })).rejects.toThrow(/script de postulaciones/);
    const pool = {
      request: () => {
        const r = { input: () => r, query: async () => Promise.reject(Object.assign(new Error('check'), { number: 547 })) };
        return r;
      },
    } as never;
    await expect(changeStatus(pool, 7, 'nominations')).rejects.toBeInstanceOf(ElectionsUnavailableError);
  });
});

describe('status column width', () => {
  // sst_election.status was NVARCHAR(10) and 'nominations' has 11 characters: the scripts must widen it.
  it('every status fits in the column the nominations scripts leave', () => {
    for (const env of ['TEST', 'PROD']) {
      const script = readFileSync(
        path.join(__dirname, '../../../prisma/manual', `2026-12-22-sst-election-nominations-${env}.sql`),
        'utf8'
      );
      const width = Number(/ALTER COLUMN status NVARCHAR\((\d+)\)/.exec(script)?.[1]);
      expect(width).toBeGreaterThan(0);
      for (const status of Object.keys(ELECTION_STATUS)) expect(status.length).toBeLessThanOrEqual(width);
    }
  });
});
