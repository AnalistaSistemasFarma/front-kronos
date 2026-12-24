import { describe, expect, it } from 'vitest';
import { categoryLabel, groupByCategory, hasNoPurchase, hasRenewals, validateSoftwareInput } from '../software';

describe('software categories', () => {
  it('accepts development with the same rules as open source', () => {
    const r = validateSoftwareInput({ companyId: 8, kind: 'software', description: 'SynerLink', category: 'development' });
    expect(r.ok && r.value.category).toBe('development');
    expect(categoryLabel('development')).toBe('Desarrollo');
    for (const category of ['open_source', 'development']) {
      expect(hasRenewals('software', category)).toBe(false);
      expect(hasNoPurchase('software', category)).toBe(true);
    }
    expect(hasNoPurchase('software', 'licenciado')).toBe(false);
    expect(hasNoPurchase('certificado', '')).toBe(false);
  });

  it('groups every category in order and adds the uncategorized group only when needed', () => {
    const items = [
      { id: 1, category: 'free' },
      { id: 2, category: 'licenciado' },
      { id: 3, category: 'free' },
    ];
    const groups = groupByCategory(items);
    expect(groups.map((g) => g.value)).toEqual(['licenciado', 'open_source', 'free', 'development']);
    expect(groups.map((g) => g.items.length)).toEqual([1, 0, 2, 0]);
    const withRest = groupByCategory([...items, { id: 4, category: '' }]);
    expect(withRest[withRest.length - 1]).toMatchObject({ value: '', items: [{ id: 4 }] });
  });
});
