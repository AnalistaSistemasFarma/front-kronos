import { describe, expect, it } from 'vitest';
import { hasActivityHold, holdSessionActivity } from '../activity-hold';

describe('activity hold', () => {
  it('is active while at least one hold is not released', () => {
    expect(hasActivityHold()).toBe(false);
    const a = holdSessionActivity();
    const b = holdSessionActivity();
    expect(hasActivityHold()).toBe(true);
    a();
    expect(hasActivityHold()).toBe(true);
    b();
    b();
    expect(hasActivityHold()).toBe(false);
  });
});
