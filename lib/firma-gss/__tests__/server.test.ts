import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ enabled: true, load: vi.fn() }));
vi.mock('../../prisma', () => ({ prisma: {} }));
vi.mock('../../orion/config', () => ({
  getOrionConfig: () => ({ enabled: m.enabled, apiBaseUrl: 'http://signature.internal', integrationApiKey: 'secret-key' }),
}));
vi.mock('../../orion/client', () => ({
  loadOrionUserSignature: m.load,
  getOrionPersonConsent: vi.fn(),
  getOrionSignerPreview: vi.fn(),
  saveOrionPersonConsent: vi.fn(),
  saveOrionUserSignature: vi.fn(),
}));

import { consultarFirmaGss } from '../server';

const EMPTY = { hasSignature: false, dataUrl: null, method: null };

describe('signature view of the profile', () => {
  beforeEach(() => {
    m.enabled = true;
    m.load.mockReset();
  });

  it('says that the service is not configured, without calling it or giving any detail', async () => {
    m.enabled = false;
    // toEqual on the whole answer: only the boolean may leave the server.
    expect(await consultarFirmaGss('a@example.com')).toEqual({ ...EMPTY, disponible: false, configured: false }); // english-check-ignore: field names of the API
    expect(m.load).not.toHaveBeenCalled();
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('down'))],
    ['answers 503', () => Promise.resolve({ ok: false, status: 503, data: null, error: 'http://signature.internal' })],
    ['does not answer in time', () => new Promise(() => {})],
  ])('is configured but not available when the service %s', async (_name, answer) => {
    m.load.mockImplementation(answer);
    expect(await consultarFirmaGss('a@example.com', 20)).toEqual({ ...EMPTY, disponible: false, configured: true }); // english-check-ignore: field names of the API
  });

  it('is available when the service answers, with or without a signature', async () => {
    m.load.mockResolvedValueOnce({ ok: false, status: 404, data: { code: 'USER_NOT_FOUND' } });
    expect(await consultarFirmaGss('a@example.com')).toEqual({ ...EMPTY, disponible: true, configured: true }); // english-check-ignore: field names of the API
    m.load.mockResolvedValueOnce({ ok: true, status: 200, data: { dataUrl: 'data:image/png;base64,AA', method: 'drawn' } });
    expect(await consultarFirmaGss('a@example.com')).toMatchObject({ configured: true, hasSignature: true, method: 'drawn' });
  });
});
