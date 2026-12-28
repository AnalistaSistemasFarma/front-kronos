import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatChatListDate } from '../client';

describe('formatChatListDate', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 25, 21, 0));
  });
  afterEach(() => vi.useRealTimers());

  it('shows only the day before today, and the year when it is another one', () => {
    expect(formatChatListDate(new Date(2026, 11, 3, 12, 54).toISOString())).toBe('3 dic');
    expect(formatChatListDate(new Date(2025, 8, 10).toISOString())).toBe('10 sep 2025');
  });

  it('keeps the time of today and ignores bad dates', () => {
    expect(formatChatListDate(new Date(2026, 11, 25, 20, 50).toISOString())).toBe('Hace 10 min');
    expect(formatChatListDate('x')).toBe('');
  });
});
