import { describe, expect, it } from 'vitest';
import type { Grantable } from '../engine';
import { cleanFolder, validateGrant, type DirectoryItem } from '../grant-rules';
import { validateReport } from '../report';
import contract from './contract.json';

const now = new Date('2027-01-15T12:00:00Z');
const grantable: Grantable[] = [{ kind: 'site', companies: { GSS: 'server', RYAN: 'runtime' }, access: ['read'], folders: { GSS: true, RYAN: false } }];
const item = (id: number, change: object = {}): DirectoryItem => ({ id, kind: 'site', company: 'GSS', code: 'quality', label: 'Quality', sensitive: false, ...change });
const directory = [item(1), item(2, { sensitive: true }), item(3, { company: 'KELAB' }), item(4, { kind: 'mailbox' }), item(5, { company: 'RYAN' })];
const grant = (change: object = {}) => validateGrant(grantable, directory, { resource: 1, access: 'read', reason: 'Prueba', ...change }, now);

describe('resources opened from the screen', () => {
  it('accepts a site, a folder and an end date', () => {
    expect(grant()).toMatchObject({ value: { folder: '', access: 'read', endsAt: null } });
    expect(grant({ folder: '/Informes/2026/', endsAt: '2027-02-01T00:00:00Z' })).toMatchObject({ value: { folder: 'Informes/2026', endsAt: '2027-02-01T00:00:00.000Z' } });
  });

  it.each([
    [{ resource: 99 }, /lista/], [{ resource: 3 }, /política base/], [{ resource: 4 }, /lista/], [{ access: 'write' }, /solo permite leer/], [{ access: 'all' }, /solo permite leer/],
    [{ folder: '../x' }, /carpeta/], [{ folder: 'a/../b' }, /carpeta/], [{ folder: 'a%2fb' }, /carpeta/], [{ resource: 5, folder: 'a' }, /no permite limitar/],
    [{ reason: ' ' }, /motivo/], [{ resource: 2, reason: 'corto' }, /protegidos/], [{ endsAt: '2027-01-01T00:00:00Z' }, /posterior/], [{ endsAt: 'x' }, /posterior/],
  ])('rejects %o', (change, message) => {
    expect(grant(change)).toMatchObject({ error: expect.stringMatching(message) });
  });

  describe('accounts of people and attendance', () => {
    const more: Grantable[] = [
      ...grantable,
      { kind: 'mailbox', companies: { GSS: 'server' }, access: ['read'], folders: { GSS: false }, domains: { GSS: 'example.com' } },
      { kind: 'drive', companies: { GSS: 'server' }, access: ['read'], folders: { GSS: true }, domains: { GSS: 'example.com' } },
      { kind: 'attendance', companies: { FARMALOGICA: 'runtime' }, access: ['read'], folders: {} },
    ];
    const open = (body: object) => validateGrant(more, directory, { access: 'read', reason: 'Autorizado por la persona', company: 'GSS', ...body }, now);
    it('accepts an account of the company and marks it as sensitive', () => {
      expect(open({ kind: 'mailbox', account: ' Ana@Example.com ' })).toMatchObject({ value: { resource: { id: 0, code: 'ana@example.com', sensitive: true } } });
      expect(open({ kind: 'drive', account: 'ana@example.com', folder: 'Informes' })).toMatchObject({ value: { folder: 'Informes' } });
      expect(open({ kind: 'attendance', company: 'FARMALOGICA' })).toMatchObject({ value: { resource: { code: 'cronoseg' } } });
    });
    it.each([
      [{ kind: 'mailbox', account: 'ana@evil.com' }], [{ kind: 'mailbox', account: 'ana@evil.com@example.com' }], [{ kind: 'mailbox', account: '*@example.com' }], [{ kind: 'mailbox', account: 'ana@example.com', company: 'OLP' }],
      [{ kind: 'mailbox', account: 'ana@example.com', reason: 'corto' }], [{ kind: 'drive', account: 'ana@example.com' }], [{ kind: 'drive', account: 'ana@example.com', folder: '../x' }],
      [{ kind: 'attendance' }], [{ kind: 'shell', company: 'GSS' }], [{ kind: 'mailbox', account: 'ana@example.com', access: 'write' }],
    ])('rejects %o', (body) => {
      expect(open(body)).toHaveProperty('error');
    });
  });

  it('rejects everything when the agent does not publish a ceiling', () => {
    expect(validateGrant(undefined, directory, { resource: 1, access: 'read', reason: 'x' }, now)).toHaveProperty('error');
  });

  it('cleans a folder like the runtime', () => {
    for (const bad of ['..', 'a//b', 'a/./b', 'a\\b', 'a:b', 'a.', 'a /b', 3]) expect(cleanFolder(bad)).toBeNull();
    expect(cleanFolder(undefined)).toBe('');
  });

  it('checks the ceiling that the runtime publishes', () => {
    const report = (value: unknown) => validateReport({ appliedRevision: 1, catalog: { ...contract.catalog, grantable: value }, usage: {}, blocks: [] });
    expect(report(grantable)).not.toBeNull();
    expect(report([{ kind: 'site', companies: { GSS: 'nobody' }, access: ['read'], folders: {} }])).toBeNull();
  });
});
