import { afterEach, describe, expect, it, vi } from 'vitest';
import { REJECTED, isPlainAuthorization, saveAuthorizationDecision } from '../decision';

afterEach(() => vi.unstubAllGlobals());

describe('what is decided with the plain call', () => {
  it('leaves signatures and document validations on their own path', () => {
    expect(isPlainAuthorization({ type_authorization: 'TESORERIA', task: 'Autorizar pago' })).toBe(true);
    expect(isPlainAuthorization({ resolution: '[orionAuth] [orionFile:f-1]', type_authorization: 'TESORERIA' })).toBe(false);
    expect(isPlainAuthorization({ resolution: '[orionReview][orionReviewFile:f-1] Validar documento' })).toBe(false);
    expect(isPlainAuthorization({ type_authorization: 'FIRMA' })).toBe(false);
    expect(isPlainAuthorization({ task: 'Autorizar firma' })).toBe(false);
  });
});

describe('answers of the call', () => {
  const decision = { taskId: 9, status: REJECTED, userId: 'me', resolution: 'Falta soporte' } as const;
  const answer = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));

  it('gives the text of the server when it refuses', async () => {
    answer(409, { error: 'Ya fue decidida' });
    expect(await saveAuthorizationDecision(decision)).toEqual({ ok: false, error: 'Ya fue decidida' });
    answer(500, {});
    expect(await saveAuthorizationDecision(decision)).toEqual({ ok: false, error: 'Error 500' });
  });

  it('says when no answer came: the decision may be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('network'))));
    expect(await saveAuthorizationDecision(decision)).toMatchObject({ ok: false, lost: true });
  });
});
