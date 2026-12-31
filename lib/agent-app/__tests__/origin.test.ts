import { NextRequest, type NextFetchEvent } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveAuthRedirect } from '../../auth/safe-redirect';
import { isVoiceOriginAllowed } from '../../chat/voice-origin';
import middleware, { config } from '../../../middleware';
import { AGENT_HOST_MATCHER_VALUE, agentAppOrigin, agentHostRule, isAgentAppHost, mainAppUrl } from '../origin';
import { signedOutUrl } from '../signed-out-url';

const MAIN = 'https://main.example:8460';
const AGENTS = 'https://apps.main.example:8460';
const env = (AGENT_APP_BASE_URL?: string, NEXTAUTH_URL: string | undefined = MAIN) =>
  ({ AGENT_APP_BASE_URL, NEXTAUTH_URL }) as unknown as NodeJS.ProcessEnv;

beforeEach(() => {
  vi.stubEnv('NEXTAUTH_URL', MAIN);
  vi.stubEnv('AGENT_APP_BASE_URL', AGENTS);
  vi.stubEnv('NEXTAUTH_SECRET', 'local-test-only');
});
afterEach(() => vi.unstubAllEnvs());

describe('AGENT_APP_BASE_URL', () => {
  it('accepts an https address with another host name', () => {
    expect(agentAppOrigin(env(AGENTS))).toBe(AGENTS);
    expect(agentAppOrigin(env(` ${AGENTS}/ `))).toBe(AGENTS);
    expect(agentAppOrigin(env('http://apps.localhost:3110', 'http://127.0.0.1:3110'))).toBe('http://apps.localhost:3110');
  });

  it.each([
    undefined,
    '',
    'not an address',
    'http://apps.main.example',
    'https://main.example:9000', // Another port of the same host: Android ignores the port.
    'https://other.example',
    'https://apps.main.example/path',
    'https://apps.main.example?x=1',
    'https://user:pass@apps.main.example',
    'javascript:alert(1)',
  ])('without a usable value there is no second address: %s', (value) => {
    expect(agentAppOrigin(env(value))).toBeNull();
  });

  it('the host must be exactly the configured one', () => {
    expect(isAgentAppHost('APPS.main.example:8460')).toBe(true);
    for (const host of [null, '', 'main.example:8460', 'apps.main.example', 'apps.evil.example:8460', 'apps.main.example:8460.evil.example']) {
      expect(isAgentAppHost(host)).toBe(false);
    }
  });
});

it('serves only what the app of an agent needs', () => {
  const by = (paths: string[]) => new Set(paths.map(agentHostRule));
  expect(by(['/a/horus/chat', '/api/chat/access', '/api/auth/session', '/api/agent-app/icon/x', '/api/correo/agente/acciones'])).toEqual(new Set(['guarded']));
  expect(by(['/login', '/change-password', '/sw.js', '/offline.html', '/icons/icon-192.png', '/agents/orus.jpg'])).toEqual(new Set(['public']));
  expect(by(['/', '/a', '/process', '/process/chat', '/process/file.png', '/home', '/portal', '/loginx'])).toEqual(new Set(['main']));
  expect(by(['/manifest.webmanifest', '/api', '/api/requests-general/x', '/api/chatx', '/api/correo/hilos', '/api/passkeys/login/options'])).toEqual(
    new Set(['not-found'])
  );
});

it('the way to the main app never changes the host', () => {
  expect(mainAppUrl('/process/chat?agent=horus&_rsc=1')).toBe(`${MAIN}/process/chat?agent=horus`);
  for (const path of ['//evil.example', '/\\evil.example', '/@evil.example', 'https://evil.example/x']) {
    expect(new URL(mainAppUrl(path)!).origin).toBe(MAIN);
  }
});

describe('middleware', () => {
  const ask = async (host: string, path: string, method = 'GET') => {
    const request = new NextRequest(`http://localhost:3000${path}`, { method, headers: { host } });
    return (await middleware(request, {} as NextFetchEvent)) as Response;
  };

  it('has the matcher of the second address and keeps the others', () => {
    const extra = config.matcher.filter((rule) => typeof rule !== 'string');
    expect(extra).toEqual([{ source: '/((?!_next/).*)', has: [{ type: 'host', value: AGENT_HOST_MATCHER_VALUE }] }]);
  });

  it('sends the pages of the main app to the main address', async () => {
    const response = await ask('apps.main.example:8460', '/process/chat?agent=horus');
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`${MAIN}/process/chat?agent=horus`);
    expect((await ask('apps.main.example:8460', '/process', 'POST')).status).toBe(404);
  });

  it('does not offer the main app and keeps the sign-in for the agent pages', async () => {
    expect((await ask('apps.main.example:8460', '/manifest.webmanifest')).status).toBe(404);
    const chat = await ask('apps.main.example:8460', '/a/horus/chat');
    expect(chat.status).toBe(307);
    expect(chat.headers.get('location')).toContain('/login?callbackUrl=%2Fa%2Fhorus%2Fchat');
  });

  it('another host with the same prefix, or no setting, gets nothing', async () => {
    const answer = async (response: Response) => [response.status, response.headers.get('location'), await response.text()];
    const foreign = await answer(await ask('apps.evil.example', '/a/horus/chat'));
    expect(foreign[0]).toBe(404);
    expect(foreign[1]).toBeNull();
    expect(foreign[2]).not.toContain('evil');
    vi.stubEnv('AGENT_APP_BASE_URL', '');
    expect(await answer(await ask('apps.main.example:8460', '/login'))).toEqual(foreign);
  });

  it('the main address works as always', async () => {
    expect((await ask('main.example:8460', '/manifest.webmanifest')).headers.get('x-middleware-next')).toBe('1');
    expect((await ask('main.example:8460', '/process')).headers.get('location')).toContain('/login?callbackUrl=%2Fprocess');
    // An installation whose main host starts like this keeps working.
    vi.stubEnv('NEXTAUTH_URL', 'https://apps.main.example:8460');
    expect((await ask('apps.main.example:8460', '/manifest.webmanifest')).headers.get('x-middleware-next')).toBe('1');
  });
});

describe('checks that compare the address', () => {
  it('the sign-in comes back only to the two addresses of the installation', () => {
    const back = `${AGENTS}/a/horus/chat`;
    expect(resolveAuthRedirect(back, MAIN, AGENTS)).toBe(back);
    expect(resolveAuthRedirect(back, MAIN)).toBe(MAIN);
    for (const url of ['https://apps.evil.example/a', 'http://apps.main.example:8460/a', 'https://apps.main.example/a', `${AGENTS}//evil.example`, 'https://x@apps.main.example:8460/a']) {
      expect(resolveAuthRedirect(url, MAIN, AGENTS)).toBe(MAIN);
    }
  });

  it('voice calls accept exactly the configured address', () => {
    const allowed = (origin: string) => isVoiceOriginAllowed(new Request(`${MAIN}/api/x`, { headers: { origin } }));
    expect(allowed(AGENTS)).toBe(true);
    expect(allowed('https://apps.evil.example:8460')).toBe(false);
    vi.stubEnv('AGENT_APP_BASE_URL', '');
    expect(allowed(AGENTS)).toBe(false);
    expect(allowed(MAIN)).toBe(true);
  });

  it('the automatic sign-out keeps the person in the app of the agent', () => {
    expect(signedOutUrl('idle', { origin: MAIN, pathname: '/process/chat' })).toBe('/login?reason=idle');
    expect(signedOutUrl('idle', { origin: AGENTS, pathname: '/a/horus/chat' })).toBe(
      `${AGENTS}/login?reason=idle&callbackUrl=%2Fa%2Fhorus%2Fchat`
    );
  });
});
