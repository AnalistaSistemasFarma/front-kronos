import { describe, expect, it, vi } from 'vitest';
import mainManifest from '../../../app/manifest';
import { agentAppManifest, agentAppName } from '../manifest';
import {
  agentAppChatPath,
  agentAppInstallPath,
  agentAppManifestPath,
  agentAppMenuHref,
  isAgentAppCode,
  isAgentAppPath,
} from '../paths';
import { agentAppPlatform, isSafariOnIos } from '../platform';

vi.mock('../../prisma', () => ({ prisma: {} }));

const icons = { any192: '/i/192', any512: '/i/512', maskable512: '/i/m512' };

describe('manifest of one agent', () => {
  const manifest = agentAppManifest({ code: 'horus', displayName: 'Orus' }, icons, false);

  it('has its own identity, start page and icons', () => {
    expect(manifest).toMatchObject({
      id: '/a/horus',
      name: 'Orus',
      short_name: 'Orus',
      start_url: '/a/horus/chat',
      scope: '/a/horus/',
      display: 'standalone',
    });
    expect(manifest.icons?.map((i) => [i.src, i.sizes, i.purpose])).toEqual([
      ['/i/192', '192x192', 'any'],
      ['/i/512', '512x512', 'any'],
      ['/i/m512', '512x512', 'maskable'],
    ]);
  });

  it('never receives shared files: that belongs to the main app', () => {
    expect(manifest.share_target).toBeUndefined();
  });

  it('keeps the start page inside its scope and outside the one of a similar code', () => {
    const other = agentAppManifest({ code: 'horus-olp', displayName: 'Orus OLP' }, icons, false);
    expect(manifest.start_url!.startsWith(manifest.scope!)).toBe(true);
    expect(other.start_url!.startsWith(manifest.scope!)).toBe(false);
  });

  it('says TEST on the testing server', () => {
    expect(agentAppName('Orus', true)).toBe('Orus TEST');
  });
});

describe('main app', () => {
  it('keeps its manifest', () => {
    const main = mainManifest();
    expect(main).toMatchObject({ id: '/', start_url: '/process', scope: '/', display: 'standalone' });
    expect(main.share_target).toBeTruthy();
    expect(JSON.stringify(main)).not.toContain('/a/');
  });
});

describe('addresses', () => {
  it('builds the addresses of one agent', () => {
    expect(agentAppInstallPath('horus')).toBe('/a/horus/install');
    expect(agentAppMenuHref('horus')).toBe('/a/horus/install?from=menu');
    expect(agentAppChatPath('horus')).toBe('/a/horus/chat');
    expect(agentAppManifestPath('horus')).toBe('/a/horus/manifest.webmanifest');
  });

  it('accepts only simple codes', () => {
    for (const code of ['horus', 'Analu', 'andrea-olp', 'a_1']) expect(isAgentAppCode(code)).toBe(true);
    for (const code of ['', '-x', '../x', 'a/b', 'a b', 'á', 'a'.repeat(61), null, 1]) expect(isAgentAppCode(code)).toBe(false);
  });

  it('knows its own pages', () => {
    expect(isAgentAppPath('/a/horus/chat')).toBe(true);
    for (const path of ['/api/chat', '/about', '/', null]) expect(isAgentAppPath(path)).toBe(false);
  });
});

describe('phone family', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1';
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15';

  it('tells iPhone, iPad, Android and computer apart', () => {
    expect(agentAppPlatform(iphone)).toBe('ios');
    expect(agentAppPlatform(mac, 5)).toBe('ios');
    expect(agentAppPlatform(mac, 0)).toBe('desktop');
    expect(agentAppPlatform('Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/143.0 Mobile Safari/537.36', 5)).toBe('android');
  });

  it('tells Safari from the other browsers of an iPhone', () => {
    expect(isSafariOnIos(iphone)).toBe(true);
    expect(isSafariOnIos(iphone.replace('Version/26.0', 'CriOS/143.0'))).toBe(false);
  });
});
