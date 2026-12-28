import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatPorts, parsePorts, parseRepository, publicWarning, splitList, validateInHouseApp } from '../inHouseApps';
import {
  GithubError,
  clearGithubCache,
  githubActivity,
  goDependencies,
  isAllowedRepository,
  languageShares,
  packageDependencies,
  runState,
  toCommit,
  tokenFor,
} from '../githubActivity';

describe('own applications: validation', () => {
  it('reads old ports as undeclared, whatever their number', () => {
    expect(parsePorts('8445 Web, 3003 Proxy; 443')).toEqual([
      { port: 8445, label: 'Web', exposure: 'undeclared' },
      { port: 3003, label: 'Proxy', exposure: 'undeclared' },
      { port: 443, label: '', exposure: 'undeclared' },
    ]);
    expect(parsePorts('')).toEqual([]);
    expect(parsePorts('70000')).toBeNull();
    expect(parsePorts('Web')).toBeNull();
  });

  it('keeps the declared exposure in the stored text', () => {
    const text = '8445 Web [internet-tls], 80 Old web [internet-plain], 3003 [internal], 443 Other';
    const ports = parsePorts(text)!;
    expect(ports.map((p) => p.exposure)).toEqual(['internet-tls', 'internet-plain', 'internal', 'undeclared']);
    expect(ports[2].label).toBe('');
    expect(formatPorts(ports)).toBe(text);
    expect(parsePorts('443 Web [other]')).toEqual([{ port: 443, label: 'Web [other]', exposure: 'undeclared' }]);
  });

  it('validates each port of the form', () => {
    const check = (ports: unknown) => {
      const v = validateInHouseApp({ name: 'App', servers: [{ environment: 'production', host: '10.0.0.1', ports }] });
      return v.ok ? v.value.servers[0].ports : v.errors.servers;
    };
    expect(check([{ port: '3003', label: 'Proxy, [internal]', exposure: 'internet-tls' }, { port: '', label: ' ', exposure: 'internal' }])).toEqual([
      { port: 3003, label: 'Proxy internal', exposure: 'internet-tls' },
    ]);
    expect(check([{ port: '70000', label: '', exposure: 'internal' }])).toContain('65535');
    expect(check([{ port: '443', exposure: 'public' }])).toContain('443');
    expect(check([{ port: '443', exposure: 'internal' }, { port: '443', exposure: 'internet-tls' }])).toContain('repetido');
    expect(check('443 Web')).toEqual([{ port: 443, label: 'Web', exposure: 'undeclared' }]);
    const many = Array.from({ length: 20 }, (_, i) => ({ port: 10000 + i, label: 'x'.repeat(40), exposure: 'internet-plain' }));
    expect(check(many)).toContain('más cortas');
  });

  it('warns only when an internal or undeclared port answers in public', () => {
    expect(publicWarning('internal', true)).toBe('internal-answers');
    expect(publicWarning('undeclared', true)).toBe('undeclared-answers');
    expect(publicWarning('internet-tls', true)).toBeNull();
    expect(publicWarning('internal', false)).toBeNull();
  });

  it('accepts owner/name or the GitHub address only', () => {
    expect(parseRepository('https://github.com/acme/front-app.git')).toBe('acme/front-app');
    expect(parseRepository('acme/front-app')).toBe('acme/front-app');
    expect(parseRepository('acme/../user')).toBeNull();
    expect(parseRepository('acme/app?x=1')).toBeNull();
    expect(parseRepository('acme')).toBeNull();
  });

  it('validates the whole form', () => {
    expect(splitList('SQL, TypeScript, SQL, ')).toEqual(['SQL', 'TypeScript']);
    const ok = validateInHouseApp({
      name: ' App ',
      repository: 'acme/app',
      branches: 'main, testing',
      servers: [{ environment: 'production', name: '', host: '10.0.0.1', ports: [{ port: 443, label: 'Web', exposure: 'internal' }] }],
    });
    expect(ok.ok && ok.value).toMatchObject({
      name: 'App',
      companyId: null,
      icon: 'app',
      branches: ['main', 'testing'],
      servers: [{ name: '10.0.0.1', host: '10.0.0.1', ports: [{ port: 443, label: 'Web', exposure: 'internal' }] }],
    });
    const bad = validateInHouseApp({ name: '', url: 'javascript:alert(1)', logo: 'data:text/html;base64,AAAA', servers: [{ environment: 'x', host: 'a b' }] });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(['logo', 'name', 'servers', 'url']);
  });
});

describe('GitHub activity', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    clearGithubCache();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('GITHUB_READ_TOKEN', '');
    vi.stubEnv('GITHUB_ALLOWED_OWNERS', 'acme');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('only reads the allowed accounts', async () => {
    expect(isAllowedRepository('ACME/app')).toBe(true);
    expect(isAllowedRepository('other/app')).toBe(false);
    await expect(githubActivity('other/app', '')).rejects.toBeInstanceOf(GithubError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses the token of each account', () => {
    expect(tokenFor('acme/app')).toBe('');
    vi.stubEnv('GITHUB_READ_TOKEN', 'one');
    expect(tokenFor('acme/app')).toBe('one');
    vi.stubEnv('GITHUB_READ_TOKEN', 'acme:one, other:two');
    expect([tokenFor('ACME/app'), tokenFor('other/app'), tokenFor('third/app')]).toEqual(['one', 'two', '']);
  });

  it('shares one answer and still shows the changes when the extras fail', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/commits')
        ? new Response(JSON.stringify([{ sha: 'abcdef1234', commit: { message: 'fix: a', author: { name: 'Ana', date: '2026-12-23T10:00:00Z' } } }]))
        : new Response('{}', { status: 403 })
    );
    const [a, b] = await Promise.all([githubActivity('acme/app', 'main'), githubActivity('acme/app', 'main')]);
    expect(a).toBe(b);
    expect(a.commits[0]).toMatchObject({ sha: 'abcdef1', title: 'fix: a', author: 'Ana' });
    expect(a.pulls).toEqual([]);
    expect(a.runs).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('explains a private repository without token', async () => {
    fetchMock.mockImplementation(async () => new Response('{}', { status: 404 }));
    await expect(githubActivity('acme/app', '')).rejects.toThrow('privado');
  });

  it('maps commits, runs, languages and dependencies', () => {
    expect(toCommit({ sha: '1234567890', commit: { message: 'Merge pull request #7 from acme/x\n\nfeat: title' } }).title).toBe('feat: title (#7)');
    expect(runState('in_progress', '')).toBe('running');
    expect(runState('completed', 'success')).toBe('success');
    expect(runState('completed', 'skipped')).toBe('cancelled');
    expect(runState('completed', 'timed_out')).toBe('failure');
    expect(languageShares({ TypeScript: 750, CSS: 250 })).toEqual([
      { name: 'TypeScript', percent: 75 },
      { name: 'CSS', percent: 25 },
    ]);
    expect(packageDependencies('{"dependencies":{"next":"16.0.0"}}')).toEqual([{ name: 'next', version: '16.0.0' }]);
    expect(packageDependencies('not json')).toEqual([]);
    expect(goDependencies('module x\nrequire (\n\tgithub.com/a/b v1.2.0\n\tgithub.com/c/d v0.1.0 // indirect\n)')).toEqual([
      { name: 'github.com/a/b', version: 'v1.2.0' },
    ]);
  });
});
