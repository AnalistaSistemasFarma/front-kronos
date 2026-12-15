import { describe, expect, it } from 'vitest';
import { historyAvailability, nextStepsBack } from '../historyNav';

describe('historyAvailability', () => {
  it('uses the Navigation API when the browser has it', () => {
    expect(historyAvailability({ canGoBack: false, canGoForward: true }, 9, 0)).toEqual({ back: false, forward: true });
    expect(historyAvailability({ canGoBack: true, canGoForward: false }, 1, 3)).toEqual({ back: true, forward: false });
  });

  it('falls back to history length and the buttons counter', () => {
    expect(historyAvailability(undefined, 1, 0)).toEqual({ back: false, forward: false });
    expect(historyAvailability(null, 4, 0)).toEqual({ back: true, forward: false });
    expect(historyAvailability({}, 4, 2)).toEqual({ back: true, forward: true });
  });
});

describe('nextStepsBack', () => {
  it('counts the moves made with the buttons', () => {
    expect(nextStepsBack(0, 'back', true)).toBe(1);
    expect(nextStepsBack(2, 'forward', true)).toBe(1);
    expect(nextStepsBack(0, 'forward', true)).toBe(0);
  });

  it('keeps the count on a browser gesture and resets it on a new page', () => {
    expect(nextStepsBack(2, null, true)).toBe(2);
    expect(nextStepsBack(2, null, false)).toBe(0);
  });
});
