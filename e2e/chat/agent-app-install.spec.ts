import { devices, expect, test, webkit, type Page } from '@playwright/test';
import { CAPTURAS, REMOTO, SECRET, capturar, hilo, sesion, simularChat } from './chat-simulado';

/**
 * App of one agent (/a/<code>) on an iPhone: menu row, closed doors and the main app unchanged.
 * The pages with an agent need the database, so CI does not run them. Locally they run against a server with
 * sample agents (`horus` allowed, `forbidden` not allowed) and E2E_AGENT_APP_FIXTURE=1.
 */
const phone = (name: string) => {
  const { userAgent, viewport, deviceScaleFactor, isMobile, hasTouch } = devices[name];
  return { userAgent, viewport, deviceScaleFactor, isMobile, hasTouch };
};
const IPHONE = { ...phone('iPhone 13'), viewport: { width: 390, height: 844 } };
const PIXEL = phone('Pixel 7');
/** The session of the page comes from the server, so the saved theme is what the page shows. */
const useDark = (page: Page) => page.addInitScript(() => localStorage.setItem('theme', 'dark'));
const FIXTURE = process.env.E2E_AGENT_APP_FIXTURE === '1';

test.describe('Agent app · closed doors', () => {
  test('without a session every agent address goes to sign in and comes back', async ({ request }) => {
    for (const path of ['/a/horus/install', '/a/horus/chat', '/a/horus/manifest.webmanifest', '/a/nobody/install']) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status()).toBe(307);
      const target = new URL(response.headers().location, 'http://local.test');
      expect(target.pathname).toBe('/login');
      expect(target.searchParams.get('callbackUrl')).toBe(path);
    }
  });

  test('an icon link that is not signed always gets the same answer', async ({ request }) => {
    const answers = new Set<string>();
    for (const token of ['x', 'horus', 'WzEsInAxIiwiMTkyIiw5OTk5OTk5OTk5XQ.' + 'A'.repeat(43), 'a'.repeat(400)]) {
      const response = await request.get(`/api/agent-app/icon/${token}`);
      const { 'cache-control': cache, 'x-content-type-options': sniff } = response.headers();
      answers.add(JSON.stringify([response.status(), cache, sniff, await response.text()]));
    }
    expect(answers.size).toBe(1);
    expect([...answers][0]).toContain('404');
    expect([...answers][0]).toContain('no-store');
  });

  test('the main app keeps its manifest and its name', async ({ request }) => {
    const manifest = await (await request.get('/manifest.webmanifest')).json();
    expect(manifest).toMatchObject({ id: '/', start_url: '/process', scope: '/', display: 'standalone' });
    expect(manifest.share_target).toBeTruthy();
    const login = await (await request.get('/login')).text();
    expect(login).toContain('rel="manifest" href="/manifest.webmanifest"');
    expect(login).toContain('/iconocel.png');
    expect(login).not.toContain('/a/');
  });
});

test.describe('Agent app · tools of the chat', () => {
  test.skip(!SECRET || (REMOTO && !FIXTURE), 'Needs the NEXTAUTH_SECRET of the local server');

  const openTools = async (page: Page) => {
    await page.goto('/process/chat?agent=horus');
    await page.getByRole('button', { name: 'Ver las herramientas de la conversación' }).click();
  };

  for (const dark of [false, true]) {
    test.describe(dark ? 'dark' : 'light', () => {
      test.use({ ...IPHONE });
      test('iPhone: the row opens the install page of that agent', async ({ page, context, baseURL }) => {
        await sesion(context, baseURL!);
        await simularChat(page, { oscuro: dark });
        if (dark) await useDark(page);
        await openTools(page);
        const row = page.getByRole('link', { name: 'Instalar app de Orus' });
        await expect(row).toHaveAttribute('href', '/a/horus/install?from=menu');
        expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await capturar(page, `menu-iphone-${dark ? 'dark' : 'light'}`);
      });
    });
  }

  test.describe('Android', () => {
    test.use({ ...PIXEL });
    test('no install row while Android has no address of its own', async ({ page, context, baseURL }) => {
      await sesion(context, baseURL!);
      await simularChat(page);
      await openTools(page);
      await expect(page.getByRole('link', { name: 'Ver la memoria de Orus' })).toBeVisible();
      await expect(page.getByTestId('install-agent-app')).toHaveCount(0);
    });
  });
});

test.describe('Agent app · pages with sample agents', () => {
  test.skip(!SECRET || !FIXTURE, 'Needs a local server with sample agents (E2E_AGENT_APP_FIXTURE=1)');
  test.use({ ...IPHONE });

  test('the page carries the name, the icon and the start page of the agent', async ({ page, context, baseURL, request }) => {
    await sesion(context, baseURL!);
    await page.goto('/a/horus');
    await expect(page).toHaveURL(/\/a\/horus\/install$/);
    await expect(page).toHaveTitle(/^Orus/);
    await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/a/horus/manifest.webmanifest');
    const icon = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
    // Without cookies: this is how the phone may ask for it.
    const image = await request.get(icon!);
    expect(image.status()).toBe(200);
    expect(image.headers()['content-type']).toBe('image/png');
    const manifest = await (await context.request.get('/a/horus/manifest.webmanifest')).json();
    expect(manifest).toMatchObject({ id: '/a/horus', start_url: '/a/horus/chat', scope: '/a/horus/' });
    expect(manifest.share_target).toBeUndefined();
  });

  test('not allowed and does not exist are the same page', async ({ page, context, baseURL }) => {
    await sesion(context, baseURL!);
    const seen: string[] = [];
    for (const code of ['forbidden', 'nobody123', 'retired']) {
      const response = await page.goto(`/a/${code}/install`);
      expect(response!.status()).toBe(404);
      await expect(page.getByRole('heading', { name: 'Este asistente no está disponible para usted' })).toBeVisible();
      seen.push(`${await page.title()}|${await page.locator('main').innerText()}`);
      expect((await context.request.get(`/a/${code}/manifest.webmanifest`)).status()).toBe(404);
    }
    expect(new Set(seen).size).toBe(1);
    await capturar(page, 'unavailable');
  });

  test('from the installed main app: copy the link', async ({ page, context, baseURL }) => {
    await sesion(context, baseURL!);
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    await page.goto('/a/horus/install?from=menu');
    await expect(page.getByRole('button', { name: 'Copiar enlace' })).toBeVisible();
    await expect(page).toHaveURL(/\/install$/);
    await capturar(page, 'install-inside-main-app');
    // The same address opened from its own icon goes on to the chat.
    await simularChat(page);
    await page.goto('/a/horus/install');
    await expect(page).toHaveURL(/\/a\/horus\/chat$/);
  });

  for (const dark of [false, true]) {
    test(`WebKit ${dark ? 'dark' : 'light'}: steps and chat of the installed app`, async ({ baseURL }) => {
      const browser = await webkit.launch();
      try {
        const context = await browser.newContext({ ...IPHONE, baseURL, serviceWorkers: 'block' });
        await sesion(context, baseURL!);
        const page = await context.newPage();
        await simularChat(page, { oscuro: dark });
        if (dark) await useDark(page);
        await page.goto('/a/horus/install');
        await expect(page.getByRole('listitem')).toHaveCount(3);
        await expect(page.getByText('Abrir como app web')).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        if (CAPTURAS) await capturar(page, `install-iphone-${dark ? 'dark' : 'light'}`);

        await page.goto('/a/horus/chat');
        await expect(hilo(page).getByText('Sí, quedó en SharePoint')).toBeVisible();
        const home = page.getByRole('link', { name: 'Abrir SynerLink' });
        await expect(home).toHaveAttribute('href', '/process/chat');
        expect((await home.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await page.getByRole('button', { name: 'Ver las herramientas de la conversación' }).click();
        await expect(page.getByTestId('install-agent-app')).toHaveCount(0);
        await expect(page.getByRole('link', { name: 'Ver la memoria de Orus' })).toHaveCount(0);
        await expect(page).toHaveURL(/\/a\/horus\/chat$/);
        await page.getByRole('button', { name: 'Ocultar las herramientas de la conversación' }).click();
        await capturar(page, `app-iphone-${dark ? 'dark' : 'light'}`);
      } finally {
        await browser.close();
      }
    });
  }
});
