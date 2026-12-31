import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const answer = (status: number, prefs: unknown) => new Response(JSON.stringify({ prefs }), { status });

describe('readUiPreference', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.resetModules();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('a failed read is not «nothing saved», and the next one asks again', async () => {
    const { readUiPreference } = await import('./useUiPreference');
    fetchMock.mockResolvedValueOnce(answer(503, {}));
    await expect(readUiPreference('feedback.celebration')).rejects.toThrow();
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(readUiPreference('feedback.celebration')).rejects.toThrow('offline');
    fetchMock.mockResolvedValueOnce(answer(200, { 'feedback.celebration': { on: false } }));
    expect(await readUiPreference('feedback.celebration')).toEqual({ on: false });
    await readUiPreference('other');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
