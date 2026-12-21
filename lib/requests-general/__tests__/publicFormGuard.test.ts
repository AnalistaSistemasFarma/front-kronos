import { describe, expect, it } from 'vitest';
import {
  FORM_TOKEN_TTL_MS,
  MIN_FILL_MS,
  SUBMIT_RULE_PER_FORM,
  SUBMIT_RULE_PER_IP,
  checkSubmitRate,
  createFormToken,
  honeypotFilled,
  rateLimitClientIp,
  verifyFormToken,
} from '../publicFormGuard';

const SECRET = 'test-secret';

describe('checkSubmitRate', () => {
  it('blocks an IP after the per-IP limit and answers a retry time', () => {
    const now = 1_000_000;
    for (let i = 0; i < SUBMIT_RULE_PER_IP.max; i++) expect(checkSubmitRate('10.0.0.1', 901, now + i).allowed).toBe(true);
    const blocked = checkSubmitRate('10.0.0.1', 901, now + 10);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    // Another IP on the same form is not affected.
    expect(checkSubmitRate('10.0.0.2', 901, now + 11).allowed).toBe(true);
  });

  it('caps the total submits of one form across many IPs', () => {
    const now = 2_000_000;
    for (let i = 0; i < SUBMIT_RULE_PER_FORM.max; i++) expect(checkSubmitRate(`ip-${i}`, 902, now + i).allowed).toBe(true);
    expect(checkSubmitRate('fresh-ip', 902, now + 500).allowed).toBe(false);
    // Other forms keep their own budget.
    expect(checkSubmitRate('fresh-ip', 903, now + 500).allowed).toBe(true);
  });
});

describe('honeypotFilled', () => {
  it('detects any content in the hidden field', () => {
    expect(honeypotFilled({ website: 'http://spam' })).toBe(true);
    expect(honeypotFilled({ website: '' })).toBe(false);
    expect(honeypotFilled({ website: '   ' })).toBe(false);
    expect(honeypotFilled({})).toBe(false);
    expect(honeypotFilled(null)).toBe(false);
  });
});

describe('form token', () => {
  const opened = 5_000_000;
  const token = createFormToken(SECRET, 258, opened);

  it('accepts a submit after the minimum fill time', () => {
    expect(verifyFormToken(SECRET, token, 258, opened + MIN_FILL_MS)).toBe('ok');
  });

  it('rejects a submit that comes too fast', () => {
    expect(verifyFormToken(SECRET, token, 258, opened + 500)).toBe('too_fast');
  });

  it('rejects an old token', () => {
    expect(verifyFormToken(SECRET, token, 258, opened + FORM_TOKEN_TTL_MS + 1)).toBe('expired');
  });

  it('rejects a token of another form, a forged one or a missing one', () => {
    expect(verifyFormToken(SECRET, token, 433, opened + MIN_FILL_MS)).toBe('invalid');
    expect(verifyFormToken('other-secret', token, 258, opened + MIN_FILL_MS)).toBe('invalid');
    const [proc, , mac] = token.split('.');
    expect(verifyFormToken(SECRET, `${proc}.${opened - 60_000}.${mac}`, 258, opened + MIN_FILL_MS)).toBe('invalid');
    expect(verifyFormToken(SECRET, undefined, 258, opened)).toBe('invalid');
    expect(verifyFormToken(SECRET, 'a.b', 258, opened)).toBe('invalid');
  });
});

describe('rateLimitClientIp', () => {
  it('reads the forwarded address without the port', () => {
    const req = new Request('http://x', { headers: { 'x-forwarded-for': '192.168.10.20:54321' } });
    expect(rateLimitClientIp(req)).toBe('192.168.10.20');
  });
});
