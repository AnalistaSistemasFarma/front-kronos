import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { encode } from 'next-auth/jwt';

/**
 * Profile, interface font: Google Fonts search and weight (2026-12-30).
 *
 * Signed session and simulated APIs: nothing reaches the database or Google. Every font file is
 * the Google Sans Flex file of the repository.
 */

const SECRET = process.env.NEXTAUTH_SECRET;
const REMOTE = Boolean(process.env.E2E_BASE_URL);
const PERSON = { email: 'person@example.com', name: 'Person', id: 'u-font', role: 'user' };
const FONT_FILE = readFileSync(path.join(process.cwd(), 'lib/theme/fuentes/google-sans-flex/GoogleSansFlex-latin.woff2'));

async function setUp(page: Page, context: BrowserContext, baseURL: string, uiFont = 'sistema') {
  const token = await encode({
    secret: SECRET!,
    token: {
      email: PERSON.email,
      name: PERSON.name,
      sub: PERSON.id,
      kronosUserId: PERSON.id,
      role: 'user',
      // The server draws the page with the font of the session.
      ...(uiFont !== 'sistema' && { uiFont }),
    },
  });
  await context.addCookies([
    { name: 'next-auth.session-token', value: token, domain: new URL(baseURL).hostname, path: '/', httpOnly: true, sameSite: 'Lax' },
  ]);
  const state = { uiFont, saved: [] as string[], sessionReads: [] as string[], files: [] as string[], fail: false, failSave: false, saveDelay: 0, sessionDelay: 0 };
  await page.route('**/api/ui-fonts/**', (route) => {
    state.files.push(decodeURIComponent(new URL(route.request().url()).pathname.replace('/api/ui-fonts/', '')));
    return state.fail ? route.fulfill({ status: 502, json: {} }) : route.fulfill({ contentType: 'font/woff2', body: FONT_FILE });
  });
  await page.route('**/api/auth/session', async (route) => {
    const { uiFont: read, sessionDelay } = state;
    state.sessionDelay = 0;
    if (sessionDelay) await new Promise((done) => setTimeout(done, sessionDelay));
    state.sessionReads.push(read);
    return route.fulfill({ json: { user: { ...PERSON, uiFont: read, colorScheme: 'light', themePalette: 'azul' }, expires: '2099-01-01T00:00:00Z' } });
  });
  await page.route('**/api/profile', async (route) => {
    const key = /name="uiFont"\r\n\r\n([^\r\n]*)/.exec(route.request().postData() ?? '')?.[1];
    if (route.request().method() === 'PUT' && key) {
      const { failSave, saveDelay } = state;
      state.saveDelay = 0;
      if (saveDelay) await new Promise((done) => setTimeout(done, saveDelay));
      if (failSave) return route.fulfill({ status: 500, json: { error: 'x' } });
      state.uiFont = key;
      state.saved.push(key);
    }
    return route.fulfill({
      json: { user: { ...PERSON, image: null, createdAt: '2026-01-01T00:00:00Z', themePalette: 'azul', colorScheme: 'light', uiFont: state.uiFont } },
    });
  });
  await page.route('**/api/profile/start-page', (route) => route.fulfill({ json: { available: false, options: [], current: null } }));
  return state;
}

const bodyStyle = (page: Page) =>
  page.locator('body').evaluate((el) => ({ family: getComputedStyle(el).fontFamily, weight: getComputedStyle(el).fontWeight }));
const titleWeight = (page: Page) => page.locator('h2, h3').first().evaluate((el) => getComputedStyle(el).fontWeight);
const search = (page: Page) => page.getByRole('textbox', { name: 'Buscar letra' });
const row = (page: Page, family: string) => page.getByRole('button', { name: new RegExp(`^${family}, `) });
const openSection = (page: Page, name: string) => page.getByRole('button', { name }).first().click();
const level = (page: Page, name: string) => page.getByText(name, { exact: true });
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test.describe('Profile · Google Fonts and weight', () => {
  test.skip(!SECRET || REMOTE, 'Needs the NEXTAUTH_SECRET of the local server (CI) to sign the test session.');

  test('finds a font, applies it, changes the weight and keeps both after a reload', async ({ page, context, baseURL }) => {
    const state = await setUp(page, context, baseURL!);
    await page.goto('/profile?seccion=apariencia');
    await search(page).fill('montserrat');
    await row(page, 'Montserrat').click();
    await expect(row(page, 'Montserrat')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await bodyStyle(page)).family).toMatch(/^"?Montserrat/);
    await expect.poll(() => state.saved.at(-1)).toBe('google:Montserrat');

    await level(page, 'Media').click();
    await expect.poll(async () => (await bodyStyle(page)).weight).toBe('500');
    expect(await titleWeight(page)).toBe('800');
    await expect.poll(() => state.saved.at(-1)).toBe('google:Montserrat@500');
    // One variable file serves every weight.
    // The simulated answers are not cached, so the same file can be asked for twice.
    expect([...new Set(state.files.filter((f) => f.startsWith('Montserrat/') && !f.endsWith('/sample')))]).toEqual(['Montserrat/variable']);

    await page.reload({ waitUntil: 'commit' });
    await page.waitForFunction(() => document.body !== null);
    // Written by the script of the page head, before React.
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-fw'))).toBe('500');
    await expect.poll(async () => (await bodyStyle(page)).family).toMatch(/^"?Montserrat/);

    await page.getByRole('button', { name: 'Volver a la original' }).click();
    await expect.poll(async () => (await bodyStyle(page)).family).not.toContain('Montserrat');
    expect((await bodyStyle(page)).weight).toBe('400');
    expect(await page.locator('html').getAttribute('data-fw')).toBeNull();
    await expect.poll(() => state.saved.at(-1)).toBe('sistema');
  });

  test('keeps the current font when the file does not arrive, and a retry works', async ({ page, context, baseURL }) => {
    const state = await setUp(page, context, baseURL!);
    await page.goto('/profile?seccion=apariencia');
    const before = await bodyStyle(page);
    await search(page).fill('lato');
    await expect(row(page, 'Lato')).toBeVisible();
    state.fail = true;
    await row(page, 'Lato').click();
    const alert = page.getByText('No se pudo cargar Lato. Se conserva la letra anterior.');
    await expect(alert).toBeVisible();
    expect(await bodyStyle(page)).toEqual(before);
    expect(state.saved).toEqual([]);
    state.fail = false;
    await alert.locator('..').getByRole('button', { name: 'Intentar de nuevo' }).click();
    await expect.poll(() => state.saved.at(-1)).toBe('google:Lato');
    await expect(alert).toBeHidden();
  });

  test('restores the saved font when the server does not keep the new one, and a retry works', async ({ page, context, baseURL }) => {
    const state = await setUp(page, context, baseURL!);
    await page.goto('/profile?seccion=apariencia');
    const before = await bodyStyle(page);
    await search(page).fill('lato');
    state.failSave = true;
    await row(page, 'Lato').click();
    const alert = page.getByText('No se pudo guardar Lato. Se conserva la letra anterior.');
    await expect(alert).toBeVisible();
    expect(await bodyStyle(page)).toEqual(before);
    state.failSave = false;
    await alert.locator('..').getByRole('button', { name: 'Intentar de nuevo' }).click();
    await expect.poll(() => state.saved.at(-1)).toBe('google:Lato');
    await expect(alert).toBeHidden();
    await expect.poll(async () => (await bodyStyle(page)).family).toMatch(/^"?Lato/);
  });

  test('the last choice wins when the first save is slow', async ({ page, context, baseURL }) => {
    const state = await setUp(page, context, baseURL!);
    await page.goto('/profile?seccion=apariencia');
    state.saveDelay = 1500;
    await search(page).fill('montserrat');
    await row(page, 'Montserrat').click();
    await expect(row(page, 'Montserrat')).toHaveAttribute('aria-pressed', 'true');
    await level(page, 'Media').click();
    await expect.poll(() => state.saved).toEqual(['google:Montserrat', 'google:Montserrat@500']);
    expect((await bodyStyle(page)).weight).toBe('500');
  });

  test('a slow session answer does not bring back the font already replaced', async ({ page, context, baseURL }) => {
    const state = await setUp(page, context, baseURL!);
    await page.goto('/profile?seccion=apariencia');
    await search(page).fill('montserrat');
    await expect(row(page, 'Montserrat')).toBeVisible();
    await page.evaluate(() => {
      const seen: (string | null)[] = [];
      Object.assign(window, { seen });
      new MutationObserver(() => seen.push(document.documentElement.getAttribute('data-fw'))).observe(document.documentElement, {
        attributeFilter: ['data-fw'],
      });
    });
    state.sessionDelay = 1500;
    await row(page, 'Montserrat').click();
    await expect.poll(() => state.saved).toEqual(['google:Montserrat']);
    await level(page, 'Media').click();
    await expect.poll(() => state.saved).toEqual(['google:Montserrat', 'google:Montserrat@500']);
    await expect.poll(async () => (await bodyStyle(page)).weight).toBe('500');
    const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
    expect(seen.slice(seen.indexOf('500')).every((weight) => weight === '500')).toBe(true);
  });

  test('a failed save after changing tabs brings back the last saved font, not the first one', async ({ page, context, baseURL }) => {
    const state = await setUp(page, context, baseURL!);
    await page.goto('/profile?seccion=apariencia');
    await search(page).fill('montserrat');
    await expect(row(page, 'Montserrat')).toBeVisible();
    state.sessionDelay = 5000;
    await row(page, 'Montserrat').click();
    await expect.poll(() => state.saved).toEqual(['google:Montserrat']);
    // Chosen while the session is being read again: it is saved without waiting for that answer.
    await level(page, 'Media').click();
    await expect.poll(() => state.saved, { timeout: 4000 }).toEqual(['google:Montserrat', 'google:Montserrat@500']);
    await expect.poll(() => state.sessionReads.at(-1), { timeout: 15_000 }).toBe('google:Montserrat@500');

    await openSection(page, 'Cuenta');
    await expect(search(page)).toBeHidden();
    await openSection(page, 'Apariencia');
    state.failSave = true;
    await search(page).fill('lato');
    await row(page, 'Lato').click();
    await expect(page.getByText('No se pudo guardar Lato. Se conserva la letra anterior.')).toBeVisible();
    expect(await bodyStyle(page)).toMatchObject({ family: expect.stringMatching(/^"?Montserrat/), weight: '500' });
  });

  test('shows a decorative font only by name or filter, and works with the keyboard', async ({ page, context, baseURL }) => {
    await setUp(page, context, baseURL!);
    await page.goto('/profile?seccion=apariencia');
    const list = page.getByRole('group', { name: 'Letras encontradas' });
    await expect(list.getByRole('button').first()).toBeVisible();
    await expect(list.getByText('Manuscrita')).toHaveCount(0);
    await search(page).fill('zzzz');
    await expect(page.getByText('No hay letras con ese nombre.')).toBeVisible();
    await page.getByRole('button', { name: 'Ver todas' }).click();
    await list.getByRole('button').first().focus();
    await page.keyboard.press('ArrowDown');
    await expect(list.getByRole('button').nth(1)).toBeFocused();
  });

  test('a new device draws the saved font and weight from the first paint', async ({ page, context, baseURL }) => {
    await setUp(page, context, baseURL!, 'google:Montserrat@600');
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        const root = document.documentElement;
        Object.assign(window, { atStart: [root.getAttribute('data-font'), root.getAttribute('data-fw')] });
      });
    });
    await page.goto('/process');
    expect(await page.evaluate(() => (window as unknown as { atStart: unknown }).atStart)).toEqual(['google', '600']);
    await expect.poll(async () => (await bodyStyle(page)).family).toContain('Montserrat');
    expect((await bodyStyle(page)).weight).toBe('600');
  });

  test('sign out forgets the font: the next person on this computer does not see it', async ({ page, context, baseURL }) => {
    await setUp(page, context, baseURL!, 'google:Montserrat@500');
    await page.goto('/profile?seccion=apariencia');
    const stored = () => page.evaluate(() => [localStorage.getItem('theme-font'), localStorage.getItem('theme-font-paint')].join(' '));
    await expect.poll(stored).toContain('Montserrat');
    await page.route('**/api/auth/csrf', (route) => route.fulfill({ json: { csrfToken: 'x' } }));
    await page.route('**/api/auth/signout', async (route) => {
      await context.clearCookies();
      await page.route('**/api/auth/session', (r) => r.fulfill({ json: {} }));
      return route.fulfill({ json: { url: `${baseURL}/login` } });
    });
    await page.getByRole('button', { name: 'Menú de usuario' }).click();
    await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
    await page.waitForURL('**/login**');
    await expect.poll(stored).not.toContain('Montserrat');
  });

  test('pages without the personal font stay the same', async ({ page, context, baseURL }) => {
    const state = await setUp(page, context, baseURL!, 'google:Montserrat@600');
    await page.goto('/');
    await page.waitForLoadState('load');
    expect(await page.locator('html').getAttribute('data-fw')).toBeNull();
    expect(state.files).toEqual([]);
  });

  test.describe('phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('fits the screen with large controls', async ({ page, context, baseURL }) => {
      const state = await setUp(page, context, baseURL!);
      await page.goto('/profile?seccion=apariencia');
      await search(page).fill('open sans');
      await row(page, 'Open Sans').tap();
      await expect.poll(() => state.saved.at(-1)).toBe('google:Open Sans');
      await level(page, 'Media').tap();
      await expect.poll(() => state.saved.at(-1)).toBe('google:Open Sans@500');
      expect(await overflow(page)).toBeLessThanOrEqual(1);
      expect((await row(page, 'Open Sans').boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(await search(page).evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px');
    });
  });
});
