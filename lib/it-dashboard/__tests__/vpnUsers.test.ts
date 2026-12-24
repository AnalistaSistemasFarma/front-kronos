import { describe, expect, it } from 'vitest';
import { matchCompany, parseVpnState, readVpnSheet, validateVpnImport, validateVpnUser } from '../vpnUsers';

const companies = [
  { id: 1, name: 'FARMALOGICA S.A.' },
  { id: 2, name: 'LABORATORIOS RYAN' },
  { id: 3, name: 'ONELATAMPHARMA' },
  { id: 8, name: 'GSS' },
];

describe('VPN users', () => {
  it('validates the three fields', () => {
    expect(validateVpnUser({ username: ' ana.ruiz ', companyId: '8', enabled: false })).toEqual({
      ok: true,
      value: { username: 'ana.ruiz', companyId: 8, enabled: false },
    });
    expect(validateVpnUser({ username: '', companyId: 8, enabled: true }).ok).toBe(false);
    expect(validateVpnUser({ username: 'x', companyId: 0, enabled: true }).ok).toBe(false);
    expect(validateVpnUser({ username: 'x', companyId: 8 }).ok).toBe(false);
  });

  it('reads the state and the company as people write them', () => {
    expect(parseVpnState('HABILITADO')).toBe(true);
    expect(parseVpnState(' Deshabilitado ')).toBe(false);
    expect(parseVpnState('')).toBeNull();
    expect(matchCompany('Farmalógica', companies)?.id).toBe(1);
    expect(matchCompany('Farmalogica S.A.S.', companies)?.id).toBe(1);
    expect(matchCompany('Ryan', companies)?.id).toBe(2);
    expect(matchCompany('One Latam Pharma', companies)?.id).toBe(3);
    expect(matchCompany('gss', companies)?.id).toBe(8);
    expect(matchCompany('Otra', companies)).toBeNull();
  });

  it('reads the sheet in any column order and reports each bad row', () => {
    const sheet = readVpnSheet(
      [
        ['Estado', 'Usuario', 'Empresa'],
        ['Habilitado', 'ana', 'GSS'],
        ['', '', ''],
        ['Quizás', 'luis', 'GSS'],
        ['Deshabilitado', 'eva', 'Otra'],
        ['Deshabilitado', '', 'GSS'],
      ],
      companies,
      null
    );
    if ('error' in sheet) throw new Error(sheet.error);
    expect(sheet.valid).toEqual([{ username: 'ana', companyId: 8, enabled: true }]);
    expect(sheet.errors.map((e) => e.row)).toEqual([4, 5, 6]);
    expect(readVpnSheet([['Nombre']], companies, 8)).toHaveProperty('error');
    expect(readVpnSheet([['Usuario', 'Estado'], ['ana', 'Habilitado']], companies, 8)).toEqual({
      valid: [{ username: 'ana', companyId: 8, enabled: true }],
      errors: [],
    });
  });

  it('keeps the last state of a repeated user', () => {
    const r = validateVpnImport([
      { username: 'Ana', companyId: 8, enabled: true },
      { username: 'ana', companyId: 8, enabled: false },
      { username: 'ana', companyId: 1, enabled: true },
    ]);
    expect(r.ok && r.value).toEqual([
      { username: 'ana', companyId: 8, enabled: false },
      { username: 'ana', companyId: 1, enabled: true },
    ]);
    expect(validateVpnImport([]).ok).toBe(false);
    expect(validateVpnImport([{ username: 'ana' }]).ok).toBe(false);
  });
});
