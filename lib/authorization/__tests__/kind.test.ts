import { describe, expect, it } from 'vitest';
import { countByKind, isAuthorizationKind, kindOf, matchesKind } from '../kind';

const signature = { isFirma: true, isReview: false };
const review = { isFirma: false, isReview: true };
const other = { isFirma: false, isReview: false };

describe('authorization kind', () => {
  it('classifies signatures and document validations as signature, the rest as other', () => {
    expect(kindOf(signature)).toBe('signature');
    expect(kindOf(review)).toBe('signature');
    expect(kindOf(other)).toBe('other');
  });

  it('matches every row when no kind is chosen', () => {
    for (const item of [signature, review, other]) expect(matchesKind(item, '')).toBe(true);
    expect(matchesKind(signature, 'other')).toBe(false);
    expect(matchesKind(other, 'signature')).toBe(false);
  });

  it('counts each kind for the switch labels', () => {
    expect(countByKind([signature, review, other, other])).toEqual({ '': 4, signature: 2, other: 2 });
    expect(countByKind([])).toEqual({ '': 0, signature: 0, other: 0 });
  });

  it('only accepts known kinds from saved state', () => {
    expect(isAuthorizationKind('')).toBe(true);
    expect(isAuthorizationKind('signature')).toBe(true);
    expect(isAuthorizationKind('legal')).toBe(false);
    expect(isAuthorizationKind(undefined)).toBe(false);
  });
});
