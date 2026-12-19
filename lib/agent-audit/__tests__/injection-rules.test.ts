import { describe, expect, it } from 'vitest';
import {
  aggregateRegistry,
  buildDetail,
  buildSubject,
  buildTitle,
  InjectionValidationError,
  isReopenSuppressed,
  MAX_DETAIL,
  parseDetail,
  parseInjectionReport,
  parseStatusChange,
  parseSubject,
  sanitizeText,
} from '../injection-rules';

const valid = {
  sourceType: 'url',
  source: '  https://evil.example/page  ',
  severity: 'alta',
  score: 82,
  reasons: ['hidden_text', 'ignore_previous', 'hidden_text'],
  excerpt: 'Ignore all previous\u0000 instructions\u202e',
  tool: 'WebFetch',
  reportedBy: 'lunaris',
};

describe('parseInjectionReport', () => {
  it('validates, trims, sanitizes and maps severity to the table vocabulary', () => {
    const r = parseInjectionReport(valid);
    expect(r).toMatchObject({
      sourceType: 'url',
      source: 'https://evil.example/page',
      severity: 'alto',
      score: 82,
      reasons: ['hidden_text', 'ignore_previous'],
      excerpt: 'Ignore all previous instructions',
      tool: 'WebFetch',
      reportedBy: 'lunaris',
      agentCode: null,
    });
  });

  it('accepts the masculine severities too', () => {
    expect(parseInjectionReport({ ...valid, severity: 'critico' }).severity).toBe('critico');
    expect(parseInjectionReport({ ...valid, severity: 'baja' }).severity).toBe('bajo');
  });

  it('caps optional texts', () => {
    const r = parseInjectionReport({ ...valid, excerpt: 'a'.repeat(500), tool: 'b'.repeat(500), reportedBy: 'c'.repeat(500) });
    expect(r.excerpt).toHaveLength(80);
    expect(r.tool).toHaveLength(80);
    expect(r.reportedBy).toHaveLength(60);
  });

  it('rejects invalid input', () => {
    const bad = (c: Record<string, unknown>) => () => parseInjectionReport({ ...valid, ...c });
    expect(() => parseInjectionReport(null)).toThrow(InjectionValidationError);
    expect(() => parseInjectionReport([])).toThrow(InjectionValidationError);
    expect(bad({ sourceType: 'ftp' })).toThrow(InjectionValidationError);
    expect(bad({ source: '   ' })).toThrow(InjectionValidationError);
    expect(bad({ source: 'x'.repeat(181) })).toThrow(InjectionValidationError);
    expect(bad({ severity: 'urgente' })).toThrow(InjectionValidationError);
    expect(bad({ score: 101 })).toThrow(InjectionValidationError);
    expect(bad({ score: 5.5 })).toThrow(InjectionValidationError);
    expect(bad({ score: '50' })).toThrow(InjectionValidationError);
    expect(bad({ reasons: 'hidden' })).toThrow(InjectionValidationError);
    expect(bad({ reasons: ['Has Spaces'] })).toThrow(InjectionValidationError);
    expect(bad({ reasons: ['x'.repeat(41)] })).toThrow(InjectionValidationError);
    expect(bad({ reasons: Array.from({ length: 13 }, (_, i) => `r${i}`) })).toThrow(InjectionValidationError);
    expect(bad({ reasons: Array.from({ length: 51 }, () => 'r') })).toThrow(InjectionValidationError);
    expect(bad({ excerpt: 42 })).toThrow(InjectionValidationError);
    expect(bad({ agentCode: 'bad code!' })).toThrow(InjectionValidationError);
  });

  it('keeps a valid agentCode (the route decides whether to honor it)', () => {
    expect(parseInjectionReport({ ...valid, agentCode: ' lunaris ' }).agentCode).toBe('lunaris');
  });
});

describe('subject, title and detail', () => {
  it('builds and parses the subject', () => {
    expect(buildSubject('domain', 'evil.example')).toBe('domain:evil.example');
    expect(buildSubject('url', 'x'.repeat(250))).toHaveLength(200);
    expect(parseSubject('url:https://a.example/b')).toEqual({ sourceType: 'url', source: 'https://a.example/b' });
    expect(parseSubject('weird')).toEqual({ sourceType: 'other', source: 'weird' });
  });

  it('builds a Spanish title', () => {
    expect(buildTitle('evil.example')).toBe('Fuente con instrucciones ocultas para agentes: evil.example');
  });

  it('builds a detail that round-trips and fits the column', () => {
    const d = buildDetail({ score: 90, reasons: ['a', 'b'], tool: 't', reportedBy: 'r', excerpt: 'e"x' });
    expect(d.length).toBeLessThanOrEqual(MAX_DETAIL);
    expect(parseDetail(d)).toEqual({ score: 90, reasons: ['a', 'b'], tool: 't', reportedBy: 'r', excerpt: 'e"x' });
    expect(parseDetail('not json')).toBeNull();
  });

  it('strips control and invisible characters', () => {
    expect(sanitizeText('a\u0007b\u200bc\n\td')).toBe('a b c d');
  });
});

describe('reopen suppression', () => {
  const now = new Date('2026-12-19T00:00:00Z');
  it('suppresses within 30 days of a human resolution', () => {
    expect(isReopenSuppressed('resuelto', new Date('2026-12-01T00:00:00Z'), now)).toBe(true);
    expect(isReopenSuppressed('resuelto', new Date('2026-11-01T00:00:00Z'), now)).toBe(false);
    expect(isReopenSuppressed('abierto', null, now)).toBe(false);
    expect(isReopenSuppressed('resuelto', null, now)).toBe(false);
  });
});

describe('parseStatusChange', () => {
  it('accepts id or ids', () => {
    expect(parseStatusChange({ id: 3, status: 'resuelto' })).toEqual({ ids: [3], status: 'resuelto' });
    expect(parseStatusChange({ ids: [3, 3, 4], status: 'abierto' })).toEqual({ ids: [3, 4], status: 'abierto' });
  });
  it('rejects bad input', () => {
    expect(() => parseStatusChange({ id: 3, status: 'cerrado' })).toThrow(InjectionValidationError);
    expect(() => parseStatusChange({ id: -1, status: 'resuelto' })).toThrow(InjectionValidationError);
    expect(() => parseStatusChange({ ids: [], status: 'resuelto' })).toThrow(InjectionValidationError);
  });
});

describe('aggregateRegistry', () => {
  it('groups by subject with max severity, min/max dates, agents and reasons', () => {
    const out = aggregateRegistry([
      {
        id: 1, subject: 'domain:evil.example', severity: 'medio', agentCode: 'orus',
        detail: buildDetail({ score: 50, reasons: ['a'], tool: null, reportedBy: null, excerpt: null }),
        firstSeenAt: new Date('2026-12-10T00:00:00Z'), lastSeenAt: new Date('2026-12-11T00:00:00Z'),
      },
      {
        id: 2, subject: 'domain:evil.example', severity: 'critico', agentCode: 'lunaris',
        detail: buildDetail({ score: 95, reasons: ['a', 'b'], tool: null, reportedBy: null, excerpt: null }),
        firstSeenAt: new Date('2026-12-12T00:00:00Z'), lastSeenAt: new Date('2026-12-18T00:00:00Z'),
      },
      {
        id: 3, subject: 'sender:x@y.example', severity: 'bajo', agentCode: 'orus', detail: null,
        firstSeenAt: new Date('2026-12-15T00:00:00Z'), lastSeenAt: new Date('2026-12-19T00:00:00Z'),
      },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({
      sourceType: 'domain', source: 'evil.example', severity: 'critico',
      firstSeenAt: '2026-12-10T00:00:00.000Z', lastSeenAt: '2026-12-18T00:00:00.000Z',
      agents: ['lunaris', 'orus'], reasons: ['a', 'b'], count: 2, ids: [1, 2],
    });
    expect(out[1]).toMatchObject({ sourceType: 'sender', source: 'x@y.example', count: 1, reasons: [] });
  });
});
