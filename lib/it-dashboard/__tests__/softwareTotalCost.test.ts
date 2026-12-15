import { describe, expect, it } from 'vitest';
import { softwareTotalCost } from '../software';

describe('softwareTotalCost', () => {
  it('multiplies licenses by unit cost', () => {
    expect(softwareTotalCost(37, 274345)).toBe(10150765);
    expect(softwareTotalCost('3', '10.5')).toBe(31.5);
  });

  it('is empty when a value is missing', () => {
    expect(softwareTotalCost(null, 100)).toBeNull();
    expect(softwareTotalCost(5, '')).toBeNull();
    expect(softwareTotalCost(undefined, undefined)).toBeNull();
  });
});
