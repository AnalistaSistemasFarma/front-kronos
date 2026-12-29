import { describe, expect, it } from 'vitest';
import { nextFollowing } from '../bottom-follow';

const base = { following: true, previousTop: 1000, top: 1000, distanceToBottom: 400, byPerson: true };

describe('nextFollowing', () => {
  it('keeps following when the content grows under a still thread', () => {
    expect(nextFollowing(base)).toBe(true);
  });
  it('keeps following when the person moves down but new messages push the bottom away', () => {
    expect(nextFollowing({ ...base, top: 1200 })).toBe(true);
  });
  it('keeps following when the browser moves the thread up without a gesture', () => {
    expect(nextFollowing({ ...base, top: 700, byPerson: false })).toBe(true);
  });
  it('stops when the person scrolls up', () => {
    expect(nextFollowing({ ...base, top: 700 })).toBe(false);
  });
  it('a small move up near the bottom does not stop it', () => {
    expect(nextFollowing({ ...base, top: 950, distanceToBottom: 50 })).toBe(true);
  });
  it('does not start again until the person reaches the bottom', () => {
    expect(nextFollowing({ ...base, following: false, top: 1300 })).toBe(false);
    expect(nextFollowing({ ...base, following: false, top: 1380, distanceToBottom: 20 })).toBe(true);
  });
});
