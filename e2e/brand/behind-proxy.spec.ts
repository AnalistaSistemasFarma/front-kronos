import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

/**
 * The brand of an installation, served as it runs in production: `next start -H 127.0.0.1` behind a proxy that ends TLS with another
 * host name. A rewrite made in the middleware answered 500 there, because Next.js took it for another site.
 */
const PORT = 3119;
const HEADERS = { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'portal.example.com', host: 'portal.example.com' };
let server: ChildProcess;
let folder: string;

test.skip(Boolean(process.env.E2E_BASE_URL), 'it starts its own server');
test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'brand-proxy-'));
  fs.writeFileSync(path.join(folder, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><title>acme-mark</title></svg>');
  fs.writeFileSync(path.join(folder, 'brand.json'), JSON.stringify({ name: 'Acme Labs', colors: { primary: '#2563eb' }, images: { logoLight: 'logo.svg', logoDark: 'logo.svg' } }));
  server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(PORT)], { env: { ...process.env, INSTANCE_BRAND_DIR: folder }, stdio: 'ignore' });
  await expect.poll(() => fetch(`http://127.0.0.1:${PORT}/login`).then((r) => r.status, () => 0), { timeout: 60_000 }).toBe(200);
});

test.afterAll(() => {
  server?.kill();
  fs.rmSync(folder, { recursive: true, force: true });
});

for (const [name, headers] of [['direct', {}], ['behind a proxy', HEADERS]] as const) {
  test(`logo, icons, manifest and service worker, ${name}`, async ({ request }) => {
    for (const [file, type] of [
      ['/Logo_Principal.svg', 'image/svg+xml'], ['/Logo_Principal_Blanco_Ancho.svg', 'image/svg+xml'], ['/icons/icon-192.png', 'image/png'], ['/favicon.ico', 'image/x-icon'],
      ['/manifest.webmanifest', 'application/manifest+json'], ['/sw.js', 'application/javascript'],
    ]) {
      const answer = await request.get(`http://127.0.0.1:${PORT}${file}`, { headers });
      expect(answer.status(), file).toBe(200);
      expect(answer.headers()['content-type'], file).toContain(type);
    }
    expect(await (await request.get(`http://127.0.0.1:${PORT}/Logo_Principal.svg`, { headers })).text()).toContain('acme-mark');
    expect((await (await request.get(`http://127.0.0.1:${PORT}/manifest.webmanifest`, { headers })).json()).name).toContain('Acme Labs');
  });
}
