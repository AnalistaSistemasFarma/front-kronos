/**
 * Public side of the preview: the tunnel reaches this proxy, never the dev server.
 * The link carries a key; without it nothing of the app is served (the app still asks for login).
 */
import http from 'node:http';
import net from 'node:net';
import { timingSafeEqual } from 'node:crypto';

const COOKIE = 'preview_key';
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(?=\/|$)/;
const PAGE = (title, text, refresh) => `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${
  refresh ? '<meta http-equiv="refresh" content="3">' : ''
}<title>${title}</title><body style="font:17px system-ui;margin:20vh auto;max-width:32rem;padding:0 1.5rem;text-align:center"><h1 style="font-size:1.4rem">${title}</h1><p>${text}</p></body></html>`;

function sameKey(given, key) {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

function cookieKey(req) {
  const pair = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  return pair?.slice(COOKIE.length + 1);
}

export function startFrontProxy({ port, appPort, session }) {
  const allowed = (req) => {
    const { key, expiresAt } = session();
    return Boolean(key) && Date.now() < expiresAt && sameKey(cookieKey(req), key);
  };
  const server = http.createServer((req, res) => {
    const { key, expiresAt } = session();
    const url = new URL(req.url, 'http://preview');
    const given = url.searchParams.get('k');
    if (given !== null && key && Date.now() < expiresAt && sameKey(given, key)) {
      url.searchParams.delete('k');
      const maxAge = Math.max(1, Math.round((expiresAt - Date.now()) / 1000));
      res.writeHead(302, {
        location: `${url.pathname.replace(/^\/+/, '/')}${url.search}`,
        'set-cookie': `${COOKIE}=${key}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`,
        'cache-control': 'no-store',
      });
      return res.end();
    }
    if (!allowed(req)) {
      res.writeHead(403, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(PAGE('Vista previa no disponible', 'El enlace venció o está incompleto. Pida uno nuevo.'));
    }
    const upstream = http.request(
      { host: '127.0.0.1', port: appPort, method: req.method, path: req.url, headers: { ...req.headers, 'x-forwarded-proto': 'https', 'x-forwarded-host': req.headers.host } },
      (up) => {
        const headers = { ...up.headers, 'x-robots-tag': 'noindex' };
        // The middleware of the dev server builds absolute redirects with its own local address.
        if (headers.location) headers.location = headers.location.replace(LOCAL_ORIGIN, `https://${req.headers.host}`);
        res.writeHead(up.statusCode, headers);
        up.pipe(res);
      }
    );
    upstream.on('error', () => {
      if (res.headersSent) return res.destroy();
      res.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(PAGE('Preparando la vista previa', 'La página se abre sola en unos segundos.', true));
    });
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });
  // Hot reload travels by WebSocket.
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    if (!allowed(req)) return socket.destroy();
    const upstream = net.connect(appPort, '127.0.0.1', () => {
      const lines = [];
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
    upstream.on('close', () => socket.destroy());
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
