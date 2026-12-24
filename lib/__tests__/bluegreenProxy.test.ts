import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// The app closes idle keep-alive sockets after 5 s. When it does so just as the proxy reuses one, the request
// is lost. Seen in testing on 2026-12-23: 502 on a script and a blank page.

let app: net.Server;
let proxy: ChildProcess;
let base = '';
let received: string[] = [];
/** The app resets the connection on the second request of each socket (as if it had just closed it). */
let resetReused = true;
let resetAlways = false;

const listen = (server: net.Server) => new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));
const freePort = async () => {
  const probe = net.createServer();
  const port = await listen(probe);
  await new Promise((r) => probe.close(r));
  return port;
};

beforeAll(async () => {
  app = net.createServer((socket) => {
    let served = 0;
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      const head = chunk.toString('latin1');
      if (!/^[A-Z]+ \S+ HTTP/.test(head)) return;
      const line = head.split(' HTTP')[0];
      received.push(line);
      if (resetAlways || (resetReused && served > 0)) return void socket.resetAndDestroy();
      served++;
      socket.write('HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: keep-alive\r\n\r\nok');
    });
  });
  const appPort = await listen(app);
  const port = await freePort();
  const state = mkdtempSync(join(tmpdir(), 'bluegreen-proxy-'));
  writeFileSync(join(state, 'active.json'), JSON.stringify({ color: 'A', port: appPort, sha: 'test' }));
  proxy = spawn(process.execPath, ['scripts/bluegreen/proxy.cjs', '--listen', String(port), '--state', state], { stdio: 'ignore' });
  base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if ((await fetch(`${base}/__bluegreen`).catch(() => null))?.ok) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('the proxy did not start');
}, 15_000);

afterAll(() => {
  proxy?.kill();
  app?.close();
});

beforeEach(async () => {
  resetReused = false;
  resetAlways = false;
  // Leaves one idle socket between the proxy and the app.
  await (await fetch(`${base}/warm-up`)).text();
  received = [];
});

describe('Blue/green proxy · idle connection closed by the app', () => {
  it('a GET lost on a reused connection is sent again: the browser gets its file, not a 502', async () => {
    resetReused = true;
    const res = await fetch(`${base}/_next/static/chunks/a.js`);
    expect([res.status, await res.text()]).toEqual([200, 'ok']);
    expect(received).toEqual(['GET /_next/static/chunks/a.js', 'GET /_next/static/chunks/a.js']);
  });

  it('a POST is never repeated: it could be applied twice', async () => {
    resetReused = true;
    const res = await fetch(`${base}/api/x`, { method: 'POST', body: 'a=1' });
    expect(res.status).toBe(502);
    expect(received.filter((l) => l.startsWith('POST'))).toHaveLength(1);
  });

  it('a new connection that fails is not repeated: the app really is down', async () => {
    resetAlways = true;
    const res = await fetch(`${base}/api/y`);
    expect(res.status).toBe(502);
    // The reused one and one new connection, no loop.
    expect(received.length).toBeLessThanOrEqual(2);
  });
});
