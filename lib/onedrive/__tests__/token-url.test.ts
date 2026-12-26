import { afterEach, expect, it, vi } from 'vitest';

const post = vi.hoisted(() => vi.fn(async () => ({ data: { access_token: 'x', expires_in: 3600 } })));
vi.mock('server-only', () => ({}));
vi.mock('axios', () => ({ default: { post } }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  delete (globalThis as Record<string, unknown>).__kronosMicrosoftToken;
  post.mockClear();
});

it.each([
  ['', 'https://login.microsoftonline.com/tenant/oauth2/v2.0/token'],
  ['http://127.0.0.1:3013/token', 'http://127.0.0.1:3013/token'],
])('asks for the key of the files where the installation says (%s)', async (value, expected) => {
  vi.stubEnv('MICROSOFTTENANTID', 'tenant');
  vi.stubEnv('MICROSOFT_TOKEN_URL', value);
  const { useGetMicrosoftToken: getToken } = await import('../../../components/microsoft-365/useGetMicrosoftToken');
  await getToken();
  expect(post).toHaveBeenCalledWith(expected, expect.anything());
});
