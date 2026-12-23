import { expect, test, type Page } from '@playwright/test';
import { encode } from 'next-auth/jwt';

/**
 * Mail module · what is painted first (2026-12-22). Microsoft Graph is simulated and SLOW on purpose: the cached
 * list and thread must be on screen before the server answers, and must disappear on logout or user change.
 */

const SECRET = process.env.NEXTAUTH_SECRET;
const SLOW_MS = 4_000;
const STORAGE_KEY = 'synerlink:mail-cache:v1';

const row = (n: number, owner: string) => ({
  id: `MSG-000${n}AAAA`, conversationId: `CONV-0${n}AAAA`, internetMessageId: `<${n}@x>`, asunto: `Asunto ${n} de ${owner}`,
  de: { nombre: `Remitente ${n}`, correo: `r${n}@gsslatam.com` }, fecha: '2026-12-22T14:00:00Z', leido: false, conAdjuntos: false, extracto: `Extracto ${n}`, categorias: [], solicitud: null, // english-check-ignore: legacy mail API field
});

interface Backend {
  user: string;
  delay: number;
  threadDelay: number;
  threads: URLSearchParams[];
  marked: unknown[];
}

async function start(page: Page, baseURL: string, options: Partial<Backend> = {}): Promise<Backend> {
  const backend: Backend = { user: 'laura', delay: 0, threadDelay: 0, threads: [], marked: [], ...options };
  const token = await encode({ secret: SECRET!, token: { email: `${backend.user}@gsslatam.com`, name: backend.user, sub: 'u-op', kronosUserId: 'u-op', role: 'user' } });
  await page.context().addCookies([{ name: 'next-auth.session-token', value: token, domain: new URL(baseURL).hostname, path: '/', httpOnly: true, sameSite: 'Lax' }]);
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const email = () => `${backend.user}@gsslatam.com`;
  await page.route('**/api/auth/session', (r) => r.fulfill({ json: { user: { email: email(), name: backend.user, id: 'u-op', role: 'user' }, expires: '2099-01-01T00:00:00Z' } }));
  await page.route('**/api/correo', async (r) => {
    await wait(backend.delay);
    return r.fulfill({
      json: {
        usuario: { id: 'u-op', nombre: backend.user, email: email() },
        empresas: [{ idCompany: 1, companyName: 'GSS' }],
        conexion: { modo: 'graph', disponible: true, correo: email(), envioHabilitado: true, etiquetarHabilitado: true, eliminarHabilitado: true, sincronizacionAutomatica: false }, // english-check-ignore: legacy mail API field
      },
    }).catch(() => undefined);
  });
  await page.route('**/api/correo/no-leidos', (r) => r.fulfill({ json: { noLeidos: 1 } }));
  await page.route('**/api/correo/carpetas', (r) => r.fulfill({ json: { carpetas: [{ id: 'FOLDER-INBOXAAAA', nombre: 'Bandeja de entrada', total: 5, noLeidos: 5 }] } }));
  await page.route('**/api/correo/mensajes**', async (r) => {
    const owner = backend.user;
    await wait(backend.delay);
    return r.fulfill({ json: { mensajes: [1, 2, 3, 4, 5].map((n) => row(n, owner)), siguiente: null } }).catch(() => undefined); // english-check-ignore: legacy mail API field
  });
  await page.route('**/api/correo/hilo?**', async (r) => {
    const q = new URL(r.request().url()).searchParams;
    backend.threads.push(q);
    const m = [1, 2, 3, 4, 5].map((n) => row(n, backend.user)).find((x) => x.conversationId === q.get('id'))!;
    await wait(backend.threadDelay);
    return r.fulfill({ json: { hilo: { conversationId: m.conversationId, asunto: m.asunto, vinculo: null, pendientes: 0, mensajes: [{ ...m, para: [], cc: [], enCaso: false, remotasBloqueadas: 0, html: `<p>CUERPO ${m.asunto}</p>`, adjuntos: [] }] } } }).catch(() => undefined); // english-check-ignore: legacy mail API field
  });
  await page.route('**/api/correo/hilo/leido', (r) => {
    backend.marked.push(r.request().postDataJSON());
    return r.fulfill({ json: { cambiados: 1 } });
  });
  return backend;
}

const stored = (page: Page) => page.evaluate((k) => window.sessionStorage.getItem(k) ?? '', STORAGE_KEY);

test.describe('Correo · cached first paint', () => {
  test.skip(!SECRET || Boolean(process.env.E2E_BASE_URL), 'Needs the CI secret to sign the session');

  test('on reload the last list is on screen before the server answers, then it is confirmed', async ({ page, baseURL }) => {
    const backend = await start(page, baseURL!);
    await page.goto('/process/correo');
    await expect(page.getByTestId('correo-fila')).toHaveCount(5);
    // Subjects may be stored in this tab; the text of the messages may not.
    expect(await stored(page)).toContain('Asunto 1 de laura');
    expect(await stored(page)).not.toContain('Extracto');
    expect(await stored(page)).not.toContain('CUERPO');

    backend.delay = SLOW_MS;
    const refreshed = page.waitForResponse('**/api/correo/mensajes**');
    await page.goto('/process/correo');
    await expect(page.getByTestId('correo-fila')).toHaveCount(5, { timeout: SLOW_MS - 1_000 });
    await expect(page.getByTestId('correo-esqueleto')).toHaveCount(0);
    await refreshed;
    await expect(page.getByTestId('correo-fila').first()).toContainText('Extracto 1');
  });

  test('a row deleted while the list is being confirmed does not come back', async ({ page, baseURL }) => {
    const backend = await start(page, baseURL!);
    await page.route('**/api/correo/eliminar', (r) => r.fulfill({ json: { eliminados: [{ id: 'MSG-0002AAAA', nuevoId: 'MSG-0002BBBB' }], yaEnEliminados: [], fallidos: [], deshacer: null, venceEn: null } })); // english-check-ignore: legacy mail API field
    await page.goto('/process/correo');
    await expect(page.getByTestId('correo-fila')).toHaveCount(5);
    backend.delay = 2_500;
    const refreshed = page.waitForResponse('**/api/correo/mensajes**');
    await page.goto('/process/correo');
    await page.getByTestId('correo-fila').nth(1).hover();
    await page.getByTestId('correo-fila-eliminar').nth(1).click();
    await expect(page.getByTestId('correo-fila')).toHaveCount(4);
    await refreshed;
    await expect(page.getByTestId('correo-fila').first()).toContainText('Extracto 1');
    await expect(page.getByTestId('correo-fila')).toHaveCount(4);
  });

  test('opening a thread paints subject and first lines at once; the newest ones are prepared without marking them as read', async ({ page, baseURL }) => {
    const backend = await start(page, baseURL!, { threadDelay: 2_000 });
    await page.goto('/process/correo');
    // Not prepared (fifth row, pointer elsewhere): the row data is on screen while the body arrives.
    await page.getByTestId('correo-fila').nth(4).dispatchEvent('click');
    const preview = page.getByTestId('correo-hilo-avance');
    await expect(preview).toContainText('Asunto 5 de laura');
    await expect(preview).toContainText('Extracto 5');
    await expect(page.frameLocator('[data-testid="correo-cuerpo"]').locator('p')).toContainText('CUERPO');
    await page.getByTestId('correo-hilo-volver').click();

    backend.threadDelay = 0;
    backend.threads.length = 0;
    backend.marked.length = 0;
    // Back in the list: at most the three newest, one by one, flagged as a prefetch.
    await expect.poll(() => backend.threads.length).toBe(3);
    await page.waitForTimeout(1_500);
    expect(backend.threads.map((q) => [q.get('id'), q.get('precarga')])).toEqual([1, 2, 3].map((n) => [`CONV-0${n}AAAA`, '1']));
    expect(backend.marked).toEqual([]);

    // Prepared: the body is there although the server is slow, and the server is asked again behind.
    backend.threadDelay = SLOW_MS;
    await page.getByTestId('correo-fila').first().dispatchEvent('click');
    await expect(page.frameLocator('[data-testid="correo-cuerpo"]').locator('p')).toContainText('CUERPO Asunto 1', { timeout: 1_500 });
    expect(backend.threads.at(-1)!.get('fresco')).toBe('1');
    expect(backend.threads.at(-1)!.get('precarga')).toBeNull();
    // Really opened: now it is marked as read, once.
    await expect.poll(() => backend.marked).toEqual([{ conversationId: 'CONV-01AAAA', leido: true }]);
  });

  test('slow inline images do not hold back the text and are downloaded once', async ({ page, baseURL }) => {
    await start(page, baseURL!);
    const html = '<p>TEXTO DEL CORREO</p>';
    await page.route('**/api/correo/hilo?**', (r) => {
      const m = row(5, 'laura');
      return r.fulfill({ json: { hilo: { conversationId: m.conversationId, asunto: m.asunto, vinculo: null, pendientes: 0, mensajes: [{ ...m, para: [], cc: [], enCaso: false, remotasBloqueadas: 0, html, adjuntos: [], imagenesPendientes: true }] } } }); // english-check-ignore: legacy mail API field
    });
    const downloads: string[] = [];
    await page.route('**/api/correo/hilo/imagenes**', async (r) => {
      downloads.push(r.request().url());
      await new Promise((x) => setTimeout(x, SLOW_MS));
      const m = row(5, 'laura');
      return r.fulfill({ json: { mensaje: { ...m, para: [], cc: [], enCaso: false, remotasBloqueadas: 0, adjuntos: [], imagenesPendientes: false, html: `${html}<img id="logo" src="data:image/png;base64,iVBORw0KGgo=">` } } }); // english-check-ignore: legacy mail API field
    });
    await page.goto('/process/correo');
    await page.getByTestId('correo-fila').nth(4).dispatchEvent('click');
    const body = page.frameLocator('[data-testid="correo-cuerpo"]');
    await expect(body.locator('p')).toContainText('TEXTO DEL CORREO', { timeout: SLOW_MS - 1_500 });
    await expect(page.getByTestId('correo-hilo-imagenes')).toBeVisible();
    await expect(body.locator('#logo')).toHaveCount(1);
    await expect(page.getByTestId('correo-hilo-imagenes')).toHaveCount(0);
    // Reopened: painted with its images, still confirmed with the server, and nothing is downloaded again.
    await page.getByTestId('correo-hilo-volver').click();
    const confirmed = page.waitForResponse('**/api/correo/hilo?**');
    await page.getByTestId('correo-fila').nth(4).dispatchEvent('click');
    await expect(body.locator('#logo')).toHaveCount(1, { timeout: 1_500 });
    await confirmed;
    await page.waitForTimeout(500);
    await expect(body.locator('#logo')).toHaveCount(1);
    expect(downloads).toHaveLength(1);
  });

  test('another user in the same tab never sees the previous mail', async ({ page, baseURL }) => {
    await start(page, baseURL!);
    await page.goto('/process/correo');
    await expect(page.getByTestId('correo-fila')).toHaveCount(5);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await start(page, baseURL!, { user: 'pedro', delay: 2_000 });
    await page.goto('/process/correo');
    await expect(page.getByTestId('correo-titulo').or(page.locator('.mantine-Loader-root')).first()).toBeVisible();
    await expect(page.getByText('de laura')).toHaveCount(0);
    await expect(page.getByTestId('correo-fila').first()).toContainText('de pedro');
    await expect(page.getByText('de laura')).toHaveCount(0);
    expect(await stored(page)).not.toContain('laura');
  });

  test('logout empties the cache, also for a response that arrives late', async ({ page, baseURL }) => {
    const backend = await start(page, baseURL!);
    await page.goto('/process/correo');
    await expect(page.getByTestId('correo-fila')).toHaveCount(5);
    expect(await stored(page)).toContain('laura');
    await page.route('**/api/auth/signout', async (r) => {
      await new Promise((x) => setTimeout(x, 1_500));
      return r.fulfill({ json: { url: `${baseURL}/login` } });
    });
    await page.route('**/api/auth/csrf', (r) => r.fulfill({ json: { csrfToken: 'x' } }));
    backend.delay = 500;
    await page.getByTestId('correo-actualizar').click();
    await page.getByRole('button', { name: 'Menú de usuario' }).click();
    await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
    await expect.poll(() => stored(page)).toBe('');
    await page.waitForTimeout(1_000);
    expect(await stored(page)).toBe('');
  });
});
