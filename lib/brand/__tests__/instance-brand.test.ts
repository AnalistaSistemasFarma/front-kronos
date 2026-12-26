// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));

import { GET } from '../../../app/api/instance-brand/route';
import manifest from '../../../app/manifest';
import middleware, { config as middlewareConfig } from '../../../middleware';
import { contrastRatio } from '../../theme/contrast';
import { getPaletteAppearance, paletteButtonHex, resolvePrimaryColor } from '../../theme/palettes';
import { brandDocumentLogo, brandImage, isSafeSvg, MAX_BRAND_IMAGE_BYTES, readBrandImage } from '../assets';
import { brandButtonColor, brandCss, brandGradient } from '../colors';
import { brandName, brandOrganization, brandText, instanceBrand, parseBrand, resetBrandCache } from '../config';
import { brandEmailLogo } from '../email';
import { BRAND_IMAGE_PATHS, BRAND_TEXT_PATHS } from '../paths';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10z" fill="#c2410c"/></svg>';

let dir: string;

function configure(json: unknown, files: Record<string, Buffer | string> = {}) {
  fs.writeFileSync(path.join(dir, 'brand.json'), typeof json === 'string' ? json : JSON.stringify(json));
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
  vi.stubEnv('INSTANCE_BRAND_DIR', dir);
  resetBrandCache();
}

const ACME = {
  name: 'Acme Robotics',
  shortName: 'Acme',
  organization: 'Acme Robotics Holding',
  colors: { primary: '#F59E0B' },
  images: { logoLight: 'light.svg', logoDark: 'dark.svg', icon: 'icon.png', documentLogo: 'doc.png' },
};
const FILES = { 'light.svg': SVG, 'dark.svg': SVG.replace('#c2410c', '#ffffff'), 'icon.png': PNG, 'doc.png': PNG };

const ask = (asset: string, headers: Record<string, string> = {}) =>
  GET(new NextRequest(`http://localhost/api/instance-brand?asset=${encodeURIComponent(asset)}`, { headers }));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'instance-brand-'));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubEnv('INSTANCE_BRAND_DIR', '');
  resetBrandCache();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetBrandCache();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('without INSTANCE_BRAND_DIR nothing changes', () => {
  it('returns every text, color and logo as received', () => {
    const text = 'SynerLink · Group Shared Services Latinoamérica · GSS Firma';
    expect(instanceBrand()).toBeNull();
    expect(brandText(text)).toBe(text);
    expect(brandName()).toBe('SynerLink');
    expect(brandOrganization('Org')).toBe('Org');
    expect(brandCss()).toBe('');
    expect(brandGradient('standard')).toBe('standard');
    expect(brandEmailLogo('https://example.com/a.png')).toBe('https://example.com/a.png');
    expect(brandDocumentLogo('light')).toBeNull();
    expect(resolvePrimaryColor('gss')).toBe('blue');
    expect(paletteButtonHex('gss', 'light')).toBeNull();
    expect(getPaletteAppearance('gss', 'light').accent).toBe('#1864ab');
    expect(manifest()).toMatchObject({ name: 'SynerLink', theme_color: '#0078D4' });
  });

  it('the middleware lets every public file through', async () => {
    for (const asset of [...Object.keys(BRAND_IMAGE_PATHS), ...BRAND_TEXT_PATHS]) {
      const res = await middleware(new NextRequest(`http://localhost${asset}`), {} as never);
      expect(res?.headers.get('x-middleware-next')).toBe('1');
      expect(res?.headers.get('x-middleware-rewrite')).toBeNull();
    }
  });
});

describe('with a brand', () => {
  it('changes names in texts and keeps the rest', () => {
    configure(ACME, FILES);
    expect(brandText('Entre a SynerLink con su contraseña')).toBe('Entre a Acme Robotics con su contraseña');
    expect(brandText('Group Shared Services Latinoamérica')).toBe('Acme Robotics Holding');
    expect(brandText('X-SynerLinkish synerlink')).toBe('X-SynerLinkish synerlink');
    expect(manifest()).toMatchObject({ name: 'Acme Robotics', short_name: 'Acme', id: '/', start_url: '/process' });
  });

  it('the product line is optional and empty by default', () => {
    expect(parseBrand(ACME).brand.productLine).toBe('');
    expect(parseBrand({ ...ACME, productLine: 'Portal' }).brand.productLine).toBe('Portal');
  });

  it.each(['#F59E0B', '#ffff00', '#00ffcc', '#111111', '#ffffff'])('%s gives readable buttons and accents', (primary) => {
    configure({ ...ACME, colors: { primary } }, FILES);
    expect(contrastRatio(brandButtonColor() as string, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    for (const mode of ['light', 'dark'] as const) {
      const vars = getPaletteAppearance('gss', mode);
      expect(contrastRatio(vars.accent, vars.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(vars.text as string, vars.bg)).toBeGreaterThanOrEqual(4.5);
    }
    // A palette that the person chose is respected.
    expect(getPaletteAppearance('forest', 'light').accent).toBe('#166534');
  });

  it('the middleware serves every public logo and icon from the brand', async () => {
    configure(ACME, FILES);
    for (const [asset, key] of Object.entries(BRAND_IMAGE_PATHS)) {
      const res = await middleware(new NextRequest(`http://localhost${asset}`), {} as never);
      expect(res?.headers.get('x-middleware-request-x-instance-brand')).toBe('1');
      expect(res?.headers.get('x-middleware-rewrite')).toBeNull(); // It would leave the server behind a proxy.
      const served = await ask(asset);
      expect(Buffer.from(await served.arrayBuffer()).equals(brandImage(key)!.body)).toBe(true);
      expect(served.headers.get('x-content-type-options')).toBe('nosniff');
    }
  });

  it('answers 304 to a known version and isolates SVG', async () => {
    configure(ACME, FILES);
    const first = await ask('/Logo_Principal.svg');
    expect(first.headers.get('content-security-policy')).toContain('sandbox');
    const again = await ask('/Logo_Principal.svg', { 'if-none-match': first.headers.get('etag') as string });
    expect(again.status).toBe(304);
  });

  it('the service worker, the offline page and the manifest carry the name', async () => {
    configure(ACME, FILES);
    const worker = await (await ask('/sw.js')).text();
    expect(worker).toContain("title: 'Acme Robotics'");
    expect(worker).not.toContain('SynerLink');
    const offline = await (await ask('/offline.html')).text();
    expect(offline).toContain('<title>Acme Robotics');
    expect(offline).not.toMatch(/SynerLink|#0078d4/i);
    expect(await (await ask('/manifest.webmanifest')).json()).toMatchObject({ name: 'Acme Robotics' });
  });

  it('e-mails use the logo of the installation, or none without a public address', () => {
    configure(ACME, FILES);
    vi.stubEnv('NEXTAUTH_URL', 'https://portal.example.com/');
    expect(brandEmailLogo('https://example.com/a.png')).toBe('https://portal.example.com/email/logo-synerlink.png');
    vi.stubEnv('NEXTAUTH_URL', '');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '');
    expect(brandEmailLogo('https://example.com/a.png')).toBe('');
  });

  it('without images it shows its own name, never another logo', () => {
    configure({ name: 'Acme Robotics', colors: { primary: '#c2410c' } });
    expect(brandImage('logoLight')?.body.toString()).toContain('Acme Robotics');
    expect(isSafeSvg(brandImage('icon')!.body.toString())).toBe(true);
    expect(brandDocumentLogo('light')).toBeNull();
  });
});

describe('a wrong folder never breaks the application', () => {
  it.each([
    ['not JSON', '{'],
    ['no name', { colors: { primary: '#c2410c' } }],
    ['markup in the name', { ...ACME, name: '<b>Acme</b>' }],
    ['a quote in the name', { ...ACME, name: "Acme'; DROP" }],
    ['a color with CSS', { ...ACME, colors: { primary: 'red;}body{' } }],
  ])('%s: the standard brand stays', (_reason, json) => {
    configure(json);
    expect(brandName()).toBe('SynerLink');
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it('serves the standard file when the folder is wrong', async () => {
    configure('{');
    const served = Buffer.from(await (await ask('/icons/icon-192.png')).arrayBuffer());
    expect(served.equals(fs.readFileSync(path.join(process.cwd(), 'public/icons/icon-192.png')))).toBe(true);
  });
});

describe('only safe images of the folder', () => {
  it.each(['../secret.png', '/etc/passwd', 'a/b.png', '..\\x.png', 'x.html', '.env', 'x.png\u0000.svg', 'brand.json'])(
    'refuses the name %s',
    (name) => {
      expect(() => readBrandImage(dir, name)).toThrow();
    }
  );

  it('refuses a link that leaves the folder', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'instance-brand-outside-'));
    fs.writeFileSync(path.join(outside, 'x.png'), PNG);
    fs.symlinkSync(path.join(outside, 'x.png'), path.join(dir, 'x.png'));
    expect(() => readBrandImage(dir, 'x.png')).toThrow(/outside/);
    fs.rmSync(outside, { recursive: true, force: true });
  });

  it('refuses large files and content of another type', () => {
    fs.writeFileSync(path.join(dir, 'big.png'), Buffer.concat([PNG, Buffer.alloc(MAX_BRAND_IMAGE_BYTES)]));
    fs.writeFileSync(path.join(dir, 'fake.png'), '<html></html>');
    expect(() => readBrandImage(dir, 'big.png')).toThrow(/1 MB/);
    expect(() => readBrandImage(dir, 'fake.png')).toThrow(/safe image/);
  });

  it.each([
    '<svg><script>alert(1)</script></svg>',
    '<svg onload="alert(1)"></svg>',
    '<svg><path/onclick=alert(1) d=""/></svg>',
    '<svg><foreignObject></foreignObject></svg>',
    '<svg><image href="https://example.com/x.png"/></svg>',
    '<svg><use href="https://example.com/x.svg#a"/></svg>',
    '<svg><rect fill="url(https://example.com/x)"/></svg>',
    '<svg><style>@import "x"</style></svg>',
    '<!DOCTYPE svg [<!ENTITY x "y">]><svg></svg>',
    '<svg><a href="java&#115;cript:alert(1)"/></svg>',
    '<html></html>',
  ])('refuses the active SVG %s', (source) => {
    expect(isSafeSvg(source)).toBe(false);
  });

  it('accepts shapes and gradients', () => {
    expect(isSafeSvg(`<?xml version="1.0"?>\n<!-- logo -->${SVG}`)).toBe(true);
    expect(
      isSafeSvg('<svg><defs><linearGradient id="a"><stop offset="0"/></linearGradient></defs><rect fill="url(#a)"/></svg>')
    ).toBe(true);
  });

  it.each(['/etc/passwd', '../package.json', '/sw.js/../../package.json', '', '__proto__', 'toString'])(
    'the route does not know the asset %s',
    async (asset) => {
      configure(ACME, FILES);
      expect((await ask(asset)).status).toBe(404);
    }
  );
});

it('the middleware matcher lists every brand path', () => {
  for (const asset of [...Object.keys(BRAND_IMAGE_PATHS), ...BRAND_TEXT_PATHS]) {
    expect(middlewareConfig.matcher).toContain(asset);
  }
});

it('sends every brand path to the route with a relative rule', async () => {
  const { BRAND_HEADER, BRAND_IMAGE_PATHS, BRAND_TEXT_PATHS, brandRewrites } = await import('../paths');
  const rules = brandRewrites();
  expect(rules.map((r) => r.source).sort()).toEqual([...Object.keys(BRAND_IMAGE_PATHS), ...BRAND_TEXT_PATHS].sort());
  expect(rules.every((r) => r.destination === `/api/instance-brand?asset=${r.source}` && r.has[0].key === BRAND_HEADER)).toBe(true);
});

it('the route also knows the file by the address of the browser', async () => {
  expect((await GET(new NextRequest('http://localhost/Logo_Principal.svg'))).status).toBe(200);
  expect((await GET(new NextRequest('http://localhost/etc/passwd'))).status).toBe(404);
});

it('the settings only name the installation, and the stored keys stay the same', async () => {
  configure(ACME, FILES);
  vi.resetModules();
  const [{ DUO_PALETTES }, { PALETTES }, { FONTS }] = await Promise.all([import('../../theme/duoPalettes'), import('../../theme/palettes'), import('../../theme/fonts')]);
  const [duo] = DUO_PALETTES;
  expect([duo.key, duo.label, duo.accent]).toEqual(['duo-gss', 'Acme Robotics suave', '#f59e0b']);
  expect(PALETTES[0]).toMatchObject({ key: 'gss', label: 'Acme Robotics' });
  expect(JSON.stringify([DUO_PALETTES, PALETTES, FONTS].map((l) => l.map((x) => [x.label, 'hint' in x ? x.hint : ''])))).not.toMatch(/GSS|SynerLink|SAPSEND|OLP/);
  vi.stubEnv('INSTANCE_BRAND_DIR', '');
  vi.resetModules();
  expect((await import('../../theme/duoPalettes')).DUO_PALETTES[0]).toEqual({ key: 'duo-gss', label: 'GSS suave', accent: '#1f3a8a', pastel: '#e4eaf8' });
});
