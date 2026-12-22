import { describe, expect, it, vi } from 'vitest';

vi.mock('../../mssqlPool', () => {
  const type = Object.assign(() => 'TYPE', { toString: () => 'TYPE' });
  return { sql: new Proxy({}, { get: (_t, key) => (key === 'MAX' ? -1 : type) }) };
});
import { createBallotToken, verifyBallotToken } from '../ballotToken';
import { BALLOT_TOKEN_TTL_MS } from '../constants';
import { castBallot, newPublicCode, newReceiptCode } from '../db';
import { isVotingOpen, parseCandidateFields, parseElectionFields } from '../input';
import { parsePhotoDataUrl } from '../photo';
import { tally } from '../tally';
import { maskDocument, nameMatches, normalizeDocument, normalizeEmail, parseVoterRows } from '../voters';

// SST committee elections (2026-12-22): voter identification, secret ballot, count and validations.

describe('voter identification', () => {
  it('accepts a document with dots or spaces, digits only', () => {
    expect(normalizeDocument('1.023.456.789')).toBe('1023456789');
    expect(normalizeDocument(' 52 123 456 ')).toBe('52123456');
    expect(normalizeDocument('123')).toBeNull();
    expect(normalizeDocument('12345678901234')).toBeNull();
    expect(normalizeDocument('12a45678')).toBeNull();
  });

  it('matches first name and surname against the listed full name, without accents or case', () => {
    const listed = 'JUAN ESTEBAN FONSECA RODRÍGUEZ';
    expect(nameMatches('Juan Fonseca', listed)).toBe(true);
    expect(nameMatches('juan esteban fonseca rodriguez', listed)).toBe(true);
    expect(nameMatches('Juan Pérez', listed)).toBe(false);
    expect(nameMatches('Juan', listed)).toBe(false);
    expect(nameMatches('Fonseca Rodríguez Juan', listed)).toBe(true);
    expect(nameMatches('Juan  Fonseca  Gómez', listed)).toBe(false);
  });

  it('loads the list pasted from Excel, skipping the header, repeated and invalid rows', () => {
    const text = [
      'Cédula\tNombre\tCorreo\tÁrea',
      '1.023.456.789\tAna María Pérez\tANA@EMPRESA.COM\tProducción',
      '52123456;Luis Gómez;;Calidad',
      '1023456789\tAna Repetida',
      'abc\tSin cédula',
      '79111222\tPedro',
      '80111222\tMaría López\tno-es-correo',
    ].join('\n');
    const r = parseVoterRows(text);
    expect(r.rows).toEqual([
      { document: '1023456789', fullName: 'Ana María Pérez', email: 'ana@empresa.com', area: 'Producción' },
      { document: '52123456', fullName: 'Luis Gómez', email: null, area: 'Calidad' },
      { document: '80111222', fullName: 'María López', email: null, area: null },
    ]);
    expect(r.errors).toHaveLength(4);
    expect(r.errors.join(' ')).toMatch(/repetida[^]*no es válida[^]*nombre completo[^]*correo/);
  });

  it('normalizes the optional e-mail and masks documents', () => {
    expect(normalizeEmail(' Ana@Empresa.com ')).toBe('ana@empresa.com');
    expect(normalizeEmail('')).toBeNull();
    expect(normalizeEmail('ana@')).toBeNull();
    expect(maskDocument('1023456789')).toBe('••••6789');
  });
});

describe('ballot permission', () => {
  const secret = 'test-secret';

  it('is valid only for its election, until it expires, and cannot be forged', () => {
    const now = 1_000_000;
    const token = createBallotToken(secret, 7, 42, now);
    expect(verifyBallotToken(secret, token, 7, now + 1000)).toEqual({ electionId: 7, voterId: 42 });
    expect(verifyBallotToken(secret, token, 8, now)).toBeNull();
    expect(verifyBallotToken(secret, token, 7, now + BALLOT_TOKEN_TTL_MS + 1)).toBeNull();
    expect(verifyBallotToken('other', token, 7, now)).toBeNull();
    const [e, , exp, sig] = token.split('.');
    expect(verifyBallotToken(secret, `${e}.43.${exp}.${sig}`, 7, now)).toBeNull();
    expect(verifyBallotToken(secret, 'x', 7, now)).toBeNull();
    expect(verifyBallotToken(secret, null, 7, now)).toBeNull();
  });
});

describe('count', () => {
  const c = (id: number, fullName: string, votes: number) => ({ id, fullName, votes });

  it('gives the principals and the alternates by votes, with participation and blank votes', () => {
    const t = tally([c(1, 'Ana', 10), c(2, 'Luis', 25), c(3, 'Marta', 7), c(4, 'Pedro', 3), c(5, 'Sara', 0)], 5, 80, 2);
    expect(t.rows.map((r) => [r.fullName, r.role])).toEqual([
      ['Luis', 'principal'],
      ['Ana', 'principal'],
      ['Marta', 'alternate'],
      ['Pedro', 'alternate'],
      ['Sara', null],
    ]);
    expect(t.total).toBe(50);
    expect(t.participation).toBeCloseTo(50 / 80);
    expect(t.hasTie).toBe(false);
    expect(t.rows[0].share).toBeCloseTo(0.5);
  });

  it('flags a tie on the border of the elected places', () => {
    expect(tally([c(1, 'Ana', 10), c(2, 'Luis', 8), c(3, 'Marta', 6)], 0, 30, 1).hasTie).toBe(false);
    const t = tally([c(1, 'Ana', 10), c(2, 'Luis', 8), c(3, 'Marta', 8)], 0, 30, 1);
    expect(t.rows.filter((r) => r.tie).map((r) => r.fullName)).toEqual(['Luis', 'Marta']);
    const t2 = tally([c(1, 'Ana', 10), c(2, 'Luis', 10), c(3, 'Marta', 2)], 0, 30, 1);
    expect(t2.hasTie).toBe(true);
    expect(t2.rows.filter((r) => r.tie).map((r) => r.fullName)).toEqual(['Ana', 'Luis']);
  });

  it('a candidate without votes is never elected', () => {
    const t = tally([c(1, 'Ana', 3), c(2, 'Luis', 0)], 1, 10, 2);
    expect(t.rows.find((r) => r.fullName === 'Luis')?.role).toBeNull();
  });
});

describe('validations', () => {
  it('validates the election fields', () => {
    const ok = parseElectionFields({ committee: 'copasst', title: '  Elección COPASST ', seats: 2, opensAt: '2027-01-02T13:00:00.000Z', closesAt: '2027-01-03T13:00:00.000Z' });
    expect(ok).toMatchObject({ value: { committee: 'copasst', title: 'Elección COPASST', seats: 2 } });
    expect(parseElectionFields({ committee: 'other', title: 'x', seats: 1 })).toHaveProperty('error');
    expect(parseElectionFields({ committee: 'coexistence', title: 'x', seats: 9 })).toHaveProperty('error');
    expect(parseElectionFields({ committee: 'coexistence', title: 'x', seats: 1, opensAt: '2027-01-03T00:00:00Z', closesAt: '2027-01-02T00:00:00Z' })).toHaveProperty('error');
    expect(parseCandidateFields({ fullName: 'Ana' })).toHaveProperty('error');
    expect(parseCandidateFields({ fullName: 'Ana Pérez', area: '' })).toEqual({ value: { fullName: 'Ana Pérez', area: null, position: null, proposal: null } });
  });

  it('knows when the vote is open', () => {
    const now = Date.parse('2027-01-02T15:00:00Z');
    expect(isVotingOpen({ status: 'open', opensAt: null, closesAt: null }, now)).toBe(true);
    expect(isVotingOpen({ status: 'draft', opensAt: null, closesAt: null }, now)).toBe(false);
    expect(isVotingOpen({ status: 'open', opensAt: '2027-01-02T16:00:00Z', closesAt: null }, now)).toBe(false);
    expect(isVotingOpen({ status: 'open', opensAt: null, closesAt: '2027-01-02T15:00:00Z' }, now)).toBe(false);
  });

  it('accepts only real JPEG, PNG or WebP photos up to 400 KB', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    expect(parsePhotoDataUrl(`data:image/png;base64,${png.toString('base64')}`)).toMatchObject({ type: 'image/png' });
    expect(parsePhotoDataUrl(`data:image/jpeg;base64,${png.toString('base64')}`)).toMatchObject({ type: 'image/png' });
    expect(parsePhotoDataUrl(`data:image/png;base64,${Buffer.from('<svg/>').toString('base64')}`)).toHaveProperty('error');
    expect(parsePhotoDataUrl('data:image/svg+xml;base64,PHN2Zy8+')).toHaveProperty('error');
    expect(parsePhotoDataUrl(`data:image/png;base64,${Buffer.concat([png, Buffer.alloc(410 * 1024)]).toString('base64')}`)).toHaveProperty('error');
    expect(parsePhotoDataUrl('')).toBeNull();
  });

  it('generates codes without look-alike characters', () => {
    expect(newPublicCode()).toMatch(/^[a-z2-9]{10}$/);
    expect(newPublicCode()).not.toMatch(/[01ilo]/);
    expect(newReceiptCode()).toMatch(/^[A-Z2-9]{8}$/);
  });
});

describe('secret ballot', () => {
  function fakePool(markRows: number, ballotRows = 1, votedAt: Date | null = null) {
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
          if (text.includes('UPDATE v SET voted_at')) return { rowsAffected: [markRows], recordset: [] };
          if (text.includes('INSERT INTO sst_election_ballot')) return { rowsAffected: [ballotRows], recordset: [] };
          return { rowsAffected: [1], recordset: [{ voted_at: votedAt }] };
        }),
      };
      return r;
    };
    const tx = { begin: vi.fn(), commit: vi.fn(), rollback: vi.fn(async () => undefined), request };
    return { pool: { transaction: () => tx, request } as never, queries, tx };
  }

  it('marks the voter and stores the ballot without any voter data, in one transaction', async () => {
    const { pool, queries, tx } = fakePool(1);
    const r = await castBallot(pool, 7, 42, 3, 'ana@empresa.com');
    expect(r).toMatchObject({ ok: true });
    expect(tx.commit).toHaveBeenCalled();
    const ballot = queries.find((q) => q.sql.includes('INSERT INTO sst_election_ballot'))!;
    expect(Object.keys(ballot.inputs).sort()).toEqual(['cid', 'id']);
    expect(ballot.inputs).toEqual({ id: 7, cid: 3 });
    expect(ballot.sql).not.toMatch(/voter|vid|voted_at|SYSUTCDATETIME/i);
  });

  it('refuses a second vote and an invalid candidate', async () => {
    const already = fakePool(0, 1, new Date());
    expect(await castBallot(already.pool, 7, 42, null, null)).toEqual({ ok: false, reason: 'already' });
    expect(already.tx.commit).not.toHaveBeenCalled();
    const closed = fakePool(0, 1, null);
    expect(await castBallot(closed.pool, 7, 42, null, null)).toEqual({ ok: false, reason: 'closed' });
    const badCandidate = fakePool(1, 0);
    expect(await castBallot(badCandidate.pool, 7, 42, 99, null)).toEqual({ ok: false, reason: 'candidate' });
    expect(badCandidate.tx.rollback).toHaveBeenCalled();
    expect(badCandidate.tx.commit).not.toHaveBeenCalled();
  });
});
