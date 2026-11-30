import { describe, it, expect } from 'vitest';
import { formatTicketDateTime, ticketNowIso } from '../dates';

// Intl may use special spaces (narrow space in "a. m."); normalize before compare.
const plain = (s: string) => s.replace(/\s/g, ' ');

describe('formatTicketDateTime', () => {
  it('shows the stored clock as-is (arrives as "...Z" but is local wall time)', () => {
    expect(plain(formatTicketDateTime('2026-11-27T10:41:00.000Z'))).toMatch(/^27 de nov de 2026, 10:41 a\. m\.$/);
    expect(plain(formatTicketDateTime('2026-11-27T19:05:00.000Z'))).toMatch(/7:05 p\. m\./);
  });

  it('for legacy tickets (stored at 00:00) shows date only', () => {
    const legacy = plain(formatTicketDateTime('2026-10-01T00:00:00.000Z'));
    expect(legacy).toBe('1 de oct de 2026');
    expect(legacy).not.toMatch(/m\./);
    expect(plain(formatTicketDateTime('2026-10-01'))).toBe('1 de oct de 2026');
  });

  it('returns the fallback when date is missing or invalid', () => {
    expect(formatTicketDateTime(undefined)).toBe('—');
    expect(formatTicketDateTime(null, 'N/A')).toBe('N/A');
    expect(formatTicketDateTime('no es fecha')).toBe('—');
  });
});

describe('ticketNowIso', () => {
  it('writes local wall time as if it were UTC, matching the server', () => {
    const now = new Date(2026, 10, 27, 10, 41, 0);
    expect(ticketNowIso(now)).toBe('2026-11-27T10:41:00.000Z');
  });
});
