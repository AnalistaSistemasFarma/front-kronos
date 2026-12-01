import { describe, expect, it } from 'vitest';
import { formatWholePesos } from './displayMoney';

describe('formatWholePesos', () => {
  it('drops the fraction and keeps Colombian thousands separators', () => {
    expect(formatWholePesos(12650909 / 120)).toBe('$ 105.424');
    expect(formatWholePesos(37952727.012)).toBe('$ 37.952.727');
  });

  it('rounds half up', () => {
    expect(formatWholePesos(105424.5)).toBe('$ 105.425');
    expect(formatWholePesos(105424.499)).toBe('$ 105.424');
    expect(formatWholePesos(-2.5)).toBe('$ -3');
  });

  it('accepts numeric strings and whole values', () => {
    expect(formatWholePesos('1000000')).toBe('$ 1.000.000');
    expect(formatWholePesos(0)).toBe('$ 0');
    expect(formatWholePesos(-0.2)).toBe('$ 0');
  });

  it('shows a dash for empty or invalid values', () => {
    expect(formatWholePesos(null)).toBe('—');
    expect(formatWholePesos(undefined)).toBe('—');
    expect(formatWholePesos('')).toBe('—');
    expect(formatWholePesos('abc')).toBe('—');
  });
});
