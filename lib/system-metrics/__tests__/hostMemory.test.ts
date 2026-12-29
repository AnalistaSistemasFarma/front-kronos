import os from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { availableHostMemory } from '../hostMemory';

const GB = 1024 ** 3;

function memory(free: number, available: number) {
  vi.spyOn(os, 'totalmem').mockReturnValue(24 * GB);
  vi.spyOn(os, 'freemem').mockReturnValue(free);
  return vi.spyOn(process, 'availableMemory').mockReturnValue(available);
}

describe('availableHostMemory', () => {
  afterEach(() => vi.restoreAllMocks());

  it('on macOS counts the memory that the system can give back', () => {
    memory(1 * GB, 9 * GB);
    expect(availableHostMemory('darwin')).toBe(9 * GB);
  });

  it.each(['win32', 'linux'] as const)('on %s it is exactly os.freemem()', (platform) => {
    const available = memory(1 * GB, 9 * GB);
    expect(availableHostMemory(platform)).toBe(os.freemem());
    expect(available).not.toHaveBeenCalled();
  });

  it('on macOS falls back to os.freemem() without a usable figure, and never exceeds the total', () => {
    const available = memory(1 * GB, 0);
    expect(availableHostMemory('darwin')).toBe(1 * GB);
    available.mockReturnValue(Number.NaN);
    expect(availableHostMemory('darwin')).toBe(1 * GB);
    available.mockReturnValue(30 * GB);
    expect(availableHostMemory('darwin')).toBe(24 * GB);
  });
});
