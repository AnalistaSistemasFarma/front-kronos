import { describe, expect, it } from 'vitest';
import {
  SGC_AUDIT_FULL_JSON_MAX_CHARS,
  SGC_AUDIT_VALUE_MASK,
  SGC_AUDIT_VALUE_MAX_CHARS,
  SGC_AUDIT_VALUE_MAX_LINES,
  auditValueChanges,
  auditValueFullJson,
  formatAuditValue,
  prettyAuditJson,
  redactAuditValue,
} from '../auditValues';

const j = (v: unknown) => JSON.stringify(v);

describe('audit trail old and new values (OQ-12)', () => {
  it('both values present: lists only the changed fields, old on one side and new on the other', () => {
    const r = auditValueChanges(j({ status: 'BORRADOR', version: 1, title: 'Same' }), j({ status: 'VIGENTE', version: 2, title: 'Same' }));
    expect(r.before).toEqual(['status: BORRADOR', 'version: 1']);
    expect(r.after).toEqual(['status: VIGENTE', 'version: 2']);
  });

  it('nested objects use dotted paths; added and removed fields are marked', () => {
    const r = auditValueChanges(j({ meta: { owner: 'a@x.com', area: 'GC' }, gone: true }), j({ meta: { owner: 'b@x.com', area: 'GC' }, added: 'yes' }));
    expect(r.before).toEqual(['meta.owner: a@x.com', 'gone: true', 'added: (no existía)']);
    expect(r.after).toEqual(['meta.owner: b@x.com', 'gone: (eliminado)', 'added: yes']);
  });

  it('identical values say there were no changes', () => {
    expect(auditValueChanges(j({ a: 1 }), j({ a: 1 }))).toEqual({ before: ['(sin cambios)'], after: ['(sin cambios)'] });
  });

  it('only the new value (creation or event): all its fields; old value empty', () => {
    const r = auditValueChanges(null, j({ code: 'OLP-GCC-04-FR-010', idDocument: 51 }));
    expect(r).toEqual({ before: [], after: ['code: OLP-GCC-04-FR-010', 'idDocument: 51'] });
  });

  it('only the old value (deletion): all its fields; new value empty', () => {
    expect(auditValueChanges(j({ file: 'a.pdf' }), '  ')).toEqual({ before: ['file: a.pdf'], after: [] });
  });

  it('neither value: both empty (not applicable)', () => {
    expect(auditValueChanges(null, undefined)).toEqual({ before: [], after: [] });
  });

  it('scalars, empty objects, arrays and text that is not JSON', () => {
    expect(auditValueChanges(j('old'), j('new'))).toEqual({ before: ['old'], after: ['new'] });
    expect(auditValueChanges('not json', null).before).toEqual(['not json']);
    expect(auditValueChanges(null, j({ list: [1, 2], empty: {}, nothing: null, blank: '' })).after).toEqual(['list: [1,2]', 'empty: {}', 'nothing: (vacío)', 'blank: ""']);
  });

  it('masks keys that could hold a secret, at any depth and inside arrays', () => {
    const r = auditValueChanges(null, j({ password: 'p', nested: { apiKey: 'k', items: [{ token: 't', ok: 1 }] }, pin: '1234', name: 'ok' }));
    expect(r.after.join('\n')).not.toMatch(/"p"|: p$|"k"|"t"|1234/m);
    expect(r.after).toContain(`password: ${SGC_AUDIT_VALUE_MASK}`);
    expect(r.after).toContain(`nested.apiKey: ${SGC_AUDIT_VALUE_MASK}`);
    expect(r.after).toContain(`pin: ${SGC_AUDIT_VALUE_MASK}`);
    expect(auditValueFullJson(j({ userPassword: 'x', otp: '9', cookie: 'c', authorization: 'Bearer z' }))).toBe(
      j({ userPassword: SGC_AUDIT_VALUE_MASK, otp: SGC_AUDIT_VALUE_MASK, cookie: SGC_AUDIT_VALUE_MASK, authorization: SGC_AUDIT_VALUE_MASK }),
    );
    expect(redactAuditValue([{ secret: 's' }, 3])).toEqual([{ secret: SGC_AUDIT_VALUE_MASK }, 3]);
    expect(redactAuditValue({ signatureHash: 'h', sha256: 'x' })).toEqual({ signatureHash: 'h', sha256: 'x' });
  });

  it('caps long values and the number of listed fields', () => {
    expect(formatAuditValue('x'.repeat(500))).toHaveLength(SGC_AUDIT_VALUE_MAX_CHARS);
    expect(formatAuditValue({ deep: 'y'.repeat(500) }).endsWith('…')).toBe(true);
    const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`f${i}`, i]));
    const r = auditValueChanges(null, j(many));
    expect(r.after).toHaveLength(SGC_AUDIT_VALUE_MAX_LINES);
    expect(r.after.at(-1)).toBe(`… y ${20 - (SGC_AUDIT_VALUE_MAX_LINES - 1)} campos más`);
    const thirteen = Object.fromEntries(Array.from({ length: SGC_AUDIT_VALUE_MAX_LINES + 1 }, (_, i) => [`g${i}`, i]));
    expect(auditValueChanges(j(thirteen), null).before.at(-1)).toBe('… y 2 campos más');
    const twelvePlusOne = Object.fromEntries(Array.from({ length: SGC_AUDIT_VALUE_MAX_LINES }, (_, i) => [`h${i}`, i]));
    expect(auditValueChanges(null, j(twelvePlusOne)).after.at(-1)).toBe(`h${SGC_AUDIT_VALUE_MAX_LINES - 1}: ${SGC_AUDIT_VALUE_MAX_LINES - 1}`);
  });

  it('very deep objects stop flattening and show the rest as JSON', () => {
    const deep = { a: { b: { c: { d: { e: 1 } } } } };
    expect(auditValueChanges(null, j(deep)).after).toEqual(['a.b.c.d: {"e":1}']);
  });

  it('full JSON: masked, compact, capped; pretty-printed for the detailed view', () => {
    expect(auditValueFullJson(null)).toBeNull();
    expect(auditValueFullJson('plain text')).toBe('plain text');
    expect(auditValueFullJson(j({ big: 'z'.repeat(40_000) }))).toHaveLength(SGC_AUDIT_FULL_JSON_MAX_CHARS);
    expect(prettyAuditJson(j({ a: 1 }))).toBe('{\n  "a": 1\n}');
    expect(prettyAuditJson('plain text')).toBe('plain text');
    expect(prettyAuditJson(null)).toBe('');
  });
});
