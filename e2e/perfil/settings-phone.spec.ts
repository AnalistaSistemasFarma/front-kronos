import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { hideDevOverlay, layoutProblems } from '../fixtures/phone-layout';

/**
 * Settings window («Configuración») on phones: nothing may be wider than the screen, in any section
 * or form, at the usual phone widths. Signed session and simulated API: no database.
 * SETTINGS_SHOTS=<folder> also saves a picture of every section.
 */
const WIDTHS = [320, 360, 390, 430];
const SHOTS = process.env.SETTINGS_SHOTS;

const USER = { id: 'u-1', name: 'Persona Con Un Nombre Bastante Largo', email: 'persona.con.correo.largo@example.com', role: 'user', themePalette: 'azul' };
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const assistant = (code: string, displayName: string, motivo: string, avatarVersion: number | null) => ({ code, displayName, avatarUrl: null, avatarVersion, motivo, config: null });

const API: Record<string, unknown> = {
  '/api/passkeys': {
    passkeys: [
      { id: 1, name: 'Celular personal con un nombre larguísimo de dispositivo', deviceType: 'multiDevice', backedUp: true, createdAt: '2026-01-01T12:00:00Z', lastUsedAt: '2026-12-01T12:00:00Z' },
    ],
  },
  '/api/profile/avatar': { disponible: true, config: null }, // english-check-ignore: field names of the API
  '/api/profile/avatar/agents': {
    agentes: [assistant('one', 'Asistente', 'responsable', 2), assistant('two', 'Asistente De Nombre Largo', 'administrador', null)],
  },
  '/api/firma-gss/mi-firma': { disponible: true, hasSignature: true, dataUrl: PIXEL, method: 'uploaded' }, // english-check-ignore: field names of the API
  '/api/firma-gss/datos-sello': { disponible: true, fullName: USER.name, idDocumentType: 'CC', idNumber: '1234567890', jobTitle: 'Coordinación de aseguramiento de calidad', hasSigningLegalConsent: false }, // english-check-ignore: field names of the API
  '/api/profile/start-page': {
    available: true,
    current: null,
    options: [{ url: '/process/a', label: 'Seguimiento de solicitudes entre departamentos y compañías', group: 'Procesos' }],
  },
};

async function mockApi(page: Page, dark = false, image: string | null = null) {
  const scheme = dark ? 'dark' : 'light';
  await hideDevOverlay(page);
  await page.addInitScript((mode) => localStorage.setItem('theme', mode), scheme);
  await page.route('**/api/**', (r) => {
    const { pathname } = new URL(r.request().url());
    if (pathname === '/api/auth/session') return r.fulfill({ json: { user: { ...USER, colorScheme: scheme }, expires: '2099-01-01T00:00:00Z' } });
    if (pathname === '/api/profile') return r.fulfill({ json: { user: { ...USER, image, createdAt: '2026-01-01T00:00:00Z' } } });
    return pathname in API ? r.fulfill({ json: API[pathname] }) : r.fulfill({ status: 404, json: {} });
  });
}

async function openSettings(page: Page, dark = false, image: string | null = null) {
  await mockApi(page, dark, image);
  await page.goto('/process');
  await page.getByRole('button', { name: 'Menú de usuario' }).tap();
  await page.getByRole('menuitem', { name: 'Perfil' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Configuración' });
  await expect(dialog.getByLabel('Nombre Completo')).toBeVisible();
  // The window opens with a scale animation: measure when it ends.
  await expect.poll(() => dialog.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(page.viewportSize()!.width);
  return dialog;
}

test.describe('Settings window on phones', () => {
  test.skip(!SECRET || REMOTO, 'Requires NEXTAUTH_SECRET of the local server (CI) to sign the test session.');

  for (const width of WIDTHS) {
    for (const dark of width === 390 || SHOTS ? [false, true] : [false]) {
      test.describe(`${width}px ${dark ? 'dark' : 'light'}`, () => {
        test.use({ viewport: { width, height: width === 320 ? 568 : 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
        test.beforeEach(async ({ context, baseURL }) => sesion(context, baseURL!));

        test('no section is wider than the screen', async ({ page }) => {
          test.setTimeout(120_000);
          const dialog = await openSettings(page, dark);
          const go = (label: string) => dialog.getByRole('navigation', { name: 'Secciones de configuración' }).getByRole('button', { name: label, exact: true }).tap();
          const check = async (step: string) => {
            expect.soft(await layoutProblems(page, ['[role="dialog"]']), step).toEqual([]);
            if (!SHOTS) return;
            mkdirSync(SHOTS, { recursive: true });
            await page.screenshot({ path: `${SHOTS}/${step}-${width}-${dark ? 'dark' : 'light'}.png` });
          };
          const scrollTo = (text: string) => dialog.getByText(text, { exact: true }).first().scrollIntoViewIfNeeded();

          await check('account');

          await go('Seguridad');
          await expect(dialog.getByRole('button', { name: 'Activar en este dispositivo' })).toBeVisible();
          await check('security');
          await dialog.getByRole('button', { name: 'Cambiar Contraseña' }).scrollIntoViewIfNeeded();
          await check('security-password');

          await go('Apariencia');
          await expect(dialog.getByText('Paleta de colores')).toBeVisible();
          await check('appearance');
          await dialog.getByText('Usar un color secundario').tap();
          await scrollTo('Así se verá');
          await check('appearance-free-color');
          await scrollTo('Distinguir compañías por color en las tablas');
          await check('appearance-end');

          await go('Celebraciones');
          await dialog.getByRole('button', { name: 'Agregar emoji' }).tap();
          await expect(dialog.getByLabel('Buscar emoji')).toBeVisible();
          await check('celebrations');
          await dialog.getByRole('button', { name: 'Volver a los originales' }).scrollIntoViewIfNeeded();
          await check('celebrations-end');

          await go('Mi avatar');
          await expect(dialog.getByTestId('avatar-canvas')).toBeVisible();
          await check('avatar');
          await dialog.getByRole('button', { name: /^Guardar avatar|^Avatar guardado/ }).scrollIntoViewIfNeeded();
          await check('avatar-end');
          await dialog.locator('[class*="pickerColumn"] button[aria-label]').first().tap();
          await expect(page.getByText(/disponibles:/)).toBeVisible();
          await check('avatar-picker');
          await page.locator('button[aria-pressed]:has(> [class*="optionLabel"])').first().tap();
          await expect(page.getByText(/disponibles:/)).toBeHidden();

          await go('Asistentes');
          await expect(dialog.getByRole('button', { name: 'Editar avatar' })).toHaveCount(2);
          await check('assistants');
          await dialog.getByRole('button', { name: 'Editar avatar' }).first().scrollIntoViewIfNeeded();
          await check('assistants-list');
          await dialog.getByRole('button', { name: 'Editar avatar' }).last().tap();
          await dialog.getByRole('button', { name: /^Guardar avatar de/ }).scrollIntoViewIfNeeded();
          await check('assistants-edit');

          await go('Mi firma');
          await expect(dialog.getByTestId('mi-firma-gss-actual')).toBeVisible();
          await check('signature');
          await dialog.getByTestId('mi-firma-gss-cambiar').tap();
          await check('signature-draw');
          await dialog.getByText('Subir imagen', { exact: true }).tap();
          await check('signature-upload');
          await dialog.getByTestId('datos-sello-editar').tap();
          await check('seal-form');
          await dialog.getByTestId('datos-sello-guardar').scrollIntoViewIfNeeded();
          await check('seal-form-end');

          await go('Página de inicio');
          await expect(dialog.getByRole('button', { name: 'Guardar página de inicio' })).toBeVisible();
          await check('start-page');
        });
      });
    }
  }

  test.describe('navigation and keyboard', () => {
    test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    test.beforeEach(async ({ context, baseURL }) => sesion(context, baseURL!));

    test('the row of sections shows that it scrolls and keeps the chosen one in view', async ({ page }) => {
      const dialog = await openSettings(page);
      const row = dialog.getByRole('navigation', { name: 'Secciones de configuración' }).locator('[class*="navList"]');
      await expect(row).toHaveAttribute('data-more-end');
      await expect(row).not.toHaveAttribute('data-more-start');
      await row.getByRole('button', { name: 'Página de inicio' }).tap();
      await expect(row).toHaveAttribute('data-more-start');
      await expect(row).not.toHaveAttribute('data-more-end');
      await expect(row.getByRole('button', { name: 'Página de inicio' })).toBeInViewport({ ratio: 1 });
    });

    test('the photo field never shows the internal path and saving keeps the photo', async ({ page }) => {
      const dialog = await openSettings(page, false, '/api/avatar/user/u-1?v=1700000000000');
      const field = dialog.getByLabel('Foto de Perfil (URL)');
      await expect(field).toHaveValue('');
      await expect(dialog.getByText('Foto actual', { exact: true })).toBeVisible();
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true });
        await page.screenshot({ path: `${SHOTS}/account-photo.png` });
      }
      const save = async () => {
        const request = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/api/profile'));
        await dialog.getByRole('button', { name: 'Guardar Cambios' }).tap();
        return (await request).postData() ?? '';
      };
      expect(await save()).not.toContain('name="image"');
      await field.fill('https://example.com/photo.png');
      const body = await save();
      expect(body).toContain('name="image"');
      expect(body).toContain('https://example.com/photo.png');
    });

    test('a finished save keeps what was typed while it was on its way', async ({ page }) => {
      const dialog = await openSettings(page);
      let answer = () => {};
      const held = new Promise<void>((resolve) => (answer = resolve));
      await page.route('**/api/profile', async (r) => {
        if (r.request().method() !== 'PUT') return r.fallback();
        await held;
        return r.fallback();
      });
      const name = dialog.getByLabel('Nombre Completo');
      const photo = dialog.getByLabel('Foto de Perfil (URL)');
      await dialog.getByRole('button', { name: 'Guardar Cambios' }).tap();
      await photo.fill('https://example.com/typed-later.png');
      await name.fill('Nombre escrito después');
      answer();
      await expect(dialog.getByText('Perfil actualizado exitosamente')).toBeVisible();
      await expect(photo).toHaveValue('https://example.com/typed-later.png');
      await expect(name).toHaveValue('Nombre escrito después');
    });

    test('the full page also keeps it when the save refreshes the session', async ({ page }) => {
      await mockApi(page);
      let answer = () => {};
      const held = new Promise<void>((resolve) => (answer = resolve));
      await page.route('**/api/profile', async (r) => {
        if (r.request().method() !== 'PUT') return r.fallback();
        await held;
        return r.fulfill({ json: { user: { ...USER, name: 'Otro nombre', image: null, createdAt: '2026-01-01T00:00:00Z' } } });
      });
      await page.goto('/profile');
      const photo = page.getByLabel('Foto de Perfil (URL)');
      await expect(page.getByLabel('Nombre Completo')).toHaveValue(USER.name);
      await page.getByRole('button', { name: 'Guardar Cambios' }).tap();
      await photo.fill('https://example.com/typed-later.png');
      const refreshed = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/auth/session'));
      answer();
      await refreshed;
      await expect(page.getByText('Perfil actualizado exitosamente')).toBeVisible();
      await expect(photo).toHaveValue('https://example.com/typed-later.png');
    });

    test('tells a signature service that is not enabled from one that is down', async ({ page }) => {
      const dialog = await openSettings(page);
      const answer = { disponible: false, hasSignature: false, dataUrl: null, method: null }; // english-check-ignore: field names of the API
      const notEnabled = dialog.getByText('La firma no está habilitada en esta instalación.');
      const down = dialog.getByText(/no responde en este momento/);
      const openSignature = async (configured: boolean) => {
        await page.route('**/api/firma-gss/mi-firma', (r) => r.fulfill({ json: { ...answer, configured } }));
        await dialog.getByRole('button', { name: 'Cuenta', exact: true }).tap();
        await dialog.getByRole('button', { name: 'Mi firma', exact: true }).tap();
      };
      await openSignature(false);
      await expect(notEnabled).toBeVisible();
      await expect(down).toHaveCount(0);
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true });
        await page.screenshot({ path: `${SHOTS}/signature-not-enabled.png` });
      }
      await openSignature(true);
      await expect(down).toBeVisible();
      await expect(notEnabled).toHaveCount(0);
    });

    test('with the keyboard open the save button can be scrolled above it', async ({ page }) => {
      const dialog = await openSettings(page);
      await dialog.getByRole('button', { name: 'Seguridad', exact: true }).tap();
      await dialog.getByLabel('Confirmar Nueva Contraseña').tap();
      // Chromium has no on-screen keyboard: report the visual viewport of an iPhone with it open.
      const visible = 844 - 336;
      await page.evaluate((height) => {
        Object.defineProperty(window.visualViewport!, 'height', { configurable: true, get: () => height });
        window.visualViewport!.dispatchEvent(new Event('resize'));
      }, visible);
      const save = dialog.getByRole('button', { name: 'Cambiar Contraseña' });
      await save.evaluate((el) => {
        const scroller = el.closest('[class*="content"][style*="--settings-keyboard"]')!;
        scroller.scrollTop = scroller.scrollHeight;
      });
      const box = (await save.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(visible);
    });
  });
});
