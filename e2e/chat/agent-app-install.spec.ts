import { devices, expect, test, webkit, type Page } from '@playwright/test';
import { CAPTURAS, REMOTO, SECRET, capturar, hilo, sesion, simularChat } from './chat-simulado';

/**
 * App of one agent (/a/<code>) on an iPhone: menu row, closed doors and the main app unchanged.
 * The pages with an agent need the database, so CI does not run them. Locally they run against a server with
 * sample agents (`horus` allowed, `forbidden` not allowed) and E2E_AGENT_APP_FIXTURE=1. The Android pages also
 * need AGENT_APP_BASE_URL=http://apps.localhost:3110 in the server and in the tests, and
 * NEXTAUTH_URL=http://main.localhost:3110 in the server (Next makes a redirect to its own address relative).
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
const AGENTS = process.env.AGENT_APP_BASE_URL;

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

  test('a host that only looks like the second address gets nothing', async ({ request }) => {
    for (const path of ['/login', '/a/horus/chat', '/manifest.webmanifest', '/api/chat/access']) {
      const response = await request.get(path, { maxRedirects: 0, headers: { host: 'apps.evil.example' } });
      expect(response.status()).toBe(404);
      expect(response.headers().location).toBeUndefined();
      expect(await response.text()).not.toContain('evil');
    }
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

    test('with its own address the row appears', async ({ page, context, baseURL }) => {
      await sesion(context, baseURL!);
      await simularChat(page, { androidAgentApps: true });
      await openTools(page);
      await expect(page.getByRole('link', { name: 'Instalar app de Orus' })).toHaveAttribute('href', '/a/horus/install?from=menu');
      await capturar(page, 'menu-android-light');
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

test.describe('Agent app · Android on its own address', () => {
  test.skip(!SECRET || !FIXTURE || !AGENTS, 'Needs the local server with sample agents and AGENT_APP_BASE_URL');
  test.use({ ...PIXEL, serviceWorkers: 'block' });

  /** Chrome announces that it can install the page. */
  const offerInstall = (page: Page, outcome: 'accepted' | 'dismissed') =>
    page.evaluate((answer) => {
      const event = new Event('beforeinstallprompt', { cancelable: true });
      Object.assign(event, {
        prompt: async () => void ((window as unknown as { prompted: boolean }).prompted = true),
        userChoice: Promise.resolve({ outcome: answer }),
      });
      window.dispatchEvent(event);
    }, outcome);

  test('it serves only the app of the agent', async ({ context }) => {
    await sesion(context, AGENTS!);
    const get = (path: string) => context.request.get(`${AGENTS}${path}`, { maxRedirects: 0 });
    expect((await get('/manifest.webmanifest')).status()).toBe(404);
    expect((await get('/api/requests-general/view-requests')).status()).toBe(404);
    expect((await get('/a/forbidden/install')).status()).toBe(404);
    const away = await get('/process/chat?agent=horus');
    expect(away.status()).toBe(307);
    expect(new URL(away.headers().location).origin).not.toBe(new URL(AGENTS!).origin);
    const manifest = await (await get('/a/horus/manifest.webmanifest')).json();
    expect(manifest).toMatchObject({ id: '/a/horus', start_url: '/a/horus/chat', scope: '/a/horus/', display: 'standalone' });
    expect(manifest.icons.map((icon: { sizes: string; purpose: string }) => `${icon.sizes} ${icon.purpose}`)).toEqual([
      '192x192 any',
      '512x512 any',
      '512x512 maskable',
    ]);
    for (const icon of manifest.icons) expect((await get(icon.src)).headers()['content-type']).toBe('image/png');
  });

  test('Chrome accepts the manifest', async ({ page, context }) => {
    await sesion(context, AGENTS!);
    await page.goto(`${AGENTS}/a/horus/install`);
    const cdp = await context.newCDPSession(page);
    const manifest = await cdp.send('Page.getAppManifest');
    expect(manifest.url).toBe(`${AGENTS}/a/horus/manifest.webmanifest`);
    expect(manifest.errors).toEqual([]);
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    // The test browser is private, and Chrome never installs from there. Nothing else may fail.
    expect(installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito')).toEqual([]);
  });

  test('from the main address the browser goes on to the second one', async ({ page, context, baseURL }) => {
    await sesion(context, baseURL!);
    await sesion(context, AGENTS!);
    await page.goto('/a/horus/install?from=menu');
    await expect(page).toHaveURL(`${AGENTS}/a/horus/install`);
    const close = new URL((await page.getByRole('link', { name: 'Cerrar y volver al chat con Orus' }).getAttribute('href'))!);
    expect(close.origin).not.toBe(new URL(AGENTS!).origin);
    expect(`${close.pathname}${close.search}`).toBe('/process/chat?agent=horus');
  });

  test('inside the installed main app: continue in the browser', async ({ page, context, baseURL }) => {
    await sesion(context, baseURL!);
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    await page.goto('/a/horus/install?from=menu');
    const link = page.getByRole('link', { name: 'Continuar en el navegador' });
    await expect(link).toHaveAttribute('href', `${AGENTS}/a/horus/install`);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(page.getByRole('button', { name: 'Copiar enlace' })).toBeVisible();
    await capturar(page, 'install-android-inside-main-app');
  });

  test('signs in on its own address and comes back to the button', async ({ page, context }) => {
    await page.goto(`${AGENTS}/a/horus/install`);
    await expect(page).toHaveURL(/\/login\?callbackUrl=%2Fa%2Fhorus%2Finstall$/);
    await expect(page.locator('link[rel="manifest"][href^="/a/"]')).toHaveCount(0);
    await page.route('**/api/auth/callback/credentials*', async (route) => {
      await sesion(context, AGENTS!);
      await route.fulfill({ json: { url: `${AGENTS}/login` } });
    });
    await page.getByLabel(/correo/i).first().fill('person@example.com');
    await page.locator('input[type="password"]').fill('not-a-real-password');
    await page.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(`${AGENTS}/a/horus/install`);
    await expect(page.getByRole('heading', { name: 'Instalar app de Orus' })).toBeVisible();
    await offerInstall(page, 'accepted');
    await expect(page.getByRole('button', { name: 'Instalar', exact: true })).toBeEnabled();
  });

  for (const dark of [false, true]) {
    test(`${dark ? 'dark' : 'light'}: button, written steps and chat`, async ({ page, context }) => {
      const shade = dark ? 'dark' : 'light';
      await sesion(context, AGENTS!);
      if (dark) await useDark(page);
      await page.goto(`${AGENTS}/a/horus/install`);
      // No offer from the browser: the steps.
      await expect(page.getByRole('listitem')).toHaveCount(3);
      await capturar(page, `install-android-steps-${shade}`);
      // A late offer changes the steps for the button.
      await offerInstall(page, 'dismissed');
      const button = page.getByRole('button', { name: 'Instalar', exact: true });
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await capturar(page, `install-android-button-${shade}`);
      await button.click();
      expect(await page.evaluate(() => (window as unknown as { prompted?: boolean }).prompted)).toBe(true);
      await expect(page.getByRole('listitem')).toHaveCount(3);
      await offerInstall(page, 'accepted');
      await button.click();
      await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
      await expect(page.getByRole('status')).toContainText('Listo. Abra la app de Orus');

      await simularChat(page, { oscuro: dark });
      await page.goto(`${AGENTS}/a/horus/chat`);
      await expect(hilo(page).getByText('Sí, quedó en SharePoint')).toBeVisible();
      const home = await page.getByRole('link', { name: 'Abrir SynerLink' }).getAttribute('href');
      expect(new URL(home!).pathname).toBe('/process/chat');
      expect(new URL(home!).origin).not.toBe(new URL(AGENTS!).origin);
      await capturar(page, `app-android-${shade}`);
    });
  }
});
