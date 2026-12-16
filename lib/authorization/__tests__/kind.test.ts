import { describe, expect, it } from 'vitest';
import { countByKind, isAuthorizationKind, kindOf, matchesKind } from '../kind';

describe('authorization kind', () => {
  it('classifies signatures and document validations as signature, the rest as other', () => {
    expect(kindOf({ isSignature: true, isReview: false })).toBe('signature');
    expect(kindOf({ isSignature: false, isReview: true })).toBe('signature');
    expect(kindOf({ isSignature: false, isReview: false })).toBe('other');
  });

  it('matches every row when no kind is chosen', () => {
    expect(matchesKind('signature', '')).toBe(true);
    expect(matchesKind('other', '')).toBe(true);
    expect(matchesKind('signature', 'other')).toBe(false);
    expect(matchesKind('other', 'signature')).toBe(false);
    expect(matchesKind('other', 'other')).toBe(true);
  });

  it('counts each kind for the switch labels', () => {
    const rows = [{ kind: 'signature' as const }, { kind: 'signature' as const }, { kind: 'other' as const }, { kind: 'other' as const }];
    expect(countByKind(rows)).toEqual({ '': 4, signature: 2, other: 2 });
    expect(countByKind([])).toEqual({ '': 0, signature: 0, other: 0 });
  });

  it('only accepts known kinds from saved state', () => {
    expect(isAuthorizationKind('')).toBe(true);
    expect(isAuthorizationKind('signature')).toBe(true);
    expect(isAuthorizationKind('legal')).toBe(false);
    expect(isAuthorizationKind(undefined)).toBe(false);
  });
});
