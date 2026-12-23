import { describe, expect, it } from 'vitest';
import { baselineKey, parseImportIds, toImport, validateBaselineInput } from '../softwareBaseline';

describe('software baseline', () => {
  it('validates the section, name, company and category', () => {
    const ok = validateBaselineInput({ section: 'specialized', name: ' AutoCAD ', companyId: '8', category: 'licenciado' });
    expect(ok).toEqual({
      ok: true,
      value: { section: 'specialized', companyId: 8, name: 'AutoCAD', provider: '', version: '', category: 'licenciado', notes: '' },
    });
    const general = validateBaselineInput({ section: 'baseline', name: 'Antivirus', companyId: '' });
    expect(general.ok && general.value.companyId).toBeNull();
    expect(validateBaselineInput({ section: 'other', name: 'x' }).ok).toBe(false);
    expect(validateBaselineInput({ section: 'baseline', name: ' ' }).ok).toBe(false);
    expect(validateBaselineInput({ section: 'baseline', name: 'x', companyId: '-1' }).ok).toBe(false);
    expect(validateBaselineInput({ section: 'baseline', name: 'x', category: 'other' }).ok).toBe(false);
    expect(validateBaselineInput({ section: 'baseline', name: 'x', notes: 'x'.repeat(501) }).ok).toBe(false);
  });

  it('reads the ids to import', () => {
    expect(parseImportIds([3, '4', 3])).toEqual([3, 4]);
    for (const bad of [[], [0], ['x'], 'x', null, Array.from({ length: 201 }, (_, i) => i + 1)]) expect(parseImportIds(bad)).toBeNull();
  });

  it('imports only software, without repeating what is in the section', () => {
    const base = { companyId: 8, provider: 'Vendor', version: '1', category: 'free' as const };
    const source = [
      { ...base, kind: 'software', description: 'Browser' },
      { ...base, kind: 'software', description: 'BROWSER' },
      { ...base, kind: 'software', description: 'Antivirus' },
      { ...base, kind: 'certificado', description: 'example.com' },
    ];
    const existing = [{ section: 'baseline' as const, companyId: 8, name: 'antivirus' }];
    expect(toImport(source, existing, 'baseline').map((i) => i.name)).toEqual(['Browser']);
    expect(toImport(source, existing, 'specialized').map((i) => i.name)).toEqual(['Browser', 'Antivirus']);
    expect(baselineKey({ section: 'baseline', companyId: null, name: 'x' })).not.toBe(baselineKey({ section: 'baseline', companyId: 8, name: 'x' }));
  });
});
