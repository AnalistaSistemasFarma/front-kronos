import { mkdirSync } from 'node:fs';
import { devices, expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { hideDevOverlay, layoutProblems } from '../fixtures/phone-layout';

/**
 * Notifications panel (2026-12-28): rows by matter and day, «Deshacer», load error and the push
 * setting behind the gear. Signed session and simulated API: no database.
 * NOTIFICATION_SHOTS=<folder> also saves a picture of every state.
 */
const SHOTS = process.env.NOTIFICATION_SHOTS;
const USER = { id: 'u-1', name: 'Persona Uno', email: 'persona@example.com', role: 'user' };
const REQUEST = '/process/request-general/view-request?id=';

type Notice = { id: number; title: string; body: string; url: string | null; read_at: string | null; created_at: string };

/** Calendar days, so that the groups do not depend on the hour of the run. */
function at(daysAgo: number, hour: number, minute = 0) {
  // The day of Colombia (UTC-5, no daylight saving time): after 19:00 the UTC day is already tomorrow.
  const date = new Date(Date.now() - 5 * 60 * 60 * 1000);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - daysAgo, hour + 5, minute)).toISOString();
}

const notice = (id: number, title: string, body: string, url: string | null, created_at: string): Notice => ({ id, title, body, url, read_at: null, created_at });
const VARIED: Notice[] = [
  notice(20, 'Firmar: Contrato de la sede norte.pdf', 'Solicitud #31 · Documento: Contrato de la sede norte.pdf', '/process/authorization?highlight=1&orionFileId=a', at(0, 10, 52)),
  notice(19, 'Acciones por vencer · SynerLink', 'AU-0002 — No conformidad de sistemas: 1 por vencer: Probar la copia de respaldo (2026-12-29)', `${REQUEST}32`, at(0, 9, 15)),
  notice(18, 'Ticket reasignado · Mesa de ayuda', '#2194 — Impresora de recepción sin conexión', '/process/help-desk/view-ticket?id=2194', at(0, 8, 40)),
  notice(17, 'Persona Dos lo mencionó · Traslado de la bodega norte', '¿Puede revisar la fecha del traslado?', '/process/proyectos/4?conversacion=9', at(0, 8, 5)),
  notice(16, 'Devuelto para corrección: Ficha técnica.docx', 'Solicitud #33 · Persona Tres: falta la fecha', `${REQUEST}33`, at(1, 16, 30)),
  notice(15, 'Acciones por vencer · SynerLink', 'AU-0002 — No conformidad de sistemas: 1 por vencer: Probar la copia de respaldo (2026-12-29)', `${REQUEST}32`, at(1, 9, 15)),
  notice(14, 'Solicitud resuelta · SynerLink', '#4809 — Cambio de computador portátil (resuelta)', `${REQUEST}4809`, at(1, 11, 20)),
  notice(13, 'Factura autorizada', 'Factura F-108 · Energía S.A.S. · Valor $ 1.200.000', '/process/invoices', at(1, 10, 5)),
  notice(12, 'Actividad asignada · SynerLink', '#4788 · Revisar el expediente — Renovación de registros sanitarios', '/process/request-general/view-activities?id=88', at(4, 9)),
];
const READ = VARIED.slice(3).map((n) => ({ ...n, id: n.id + 100, read_at: at(0, 7) }));
const LONG: Notice[] = [
  notice(3, 'Firmar: Contrato_de_prestacion_de_servicios_de_aseo_y_cafeteria_sede_norte_2027_version_final_firmada_por_todos.pdf', 'Solicitud #31', `${REQUEST}31`, at(0, 10, 52)),
  notice(2, 'Acciones vencidas · SynerLink', 'AU-0002 — No conformidad para sistemas por copias de respaldo sin verificar en la sede principal y en la bodega: 2 vencida(s): Uno (2026-12-01); Dos (2026-12-02) · 1 por vencer: Tres (2026-12-29)', `${REQUEST}32`, at(0, 9, 15)),
  notice(1, 'Un aviso con un texto que el panel no conoce', 'Este es el texto completo que hoy llega en la notificación y que se conserva tal como está porque no se sabe qué parte es el asunto.', null, at(0, 8)),
];

interface Options {
  unread?: Notice[];
  hasMore?: boolean;
  fail?: boolean;
  theme?: 'light' | 'dark';
  palette?: string;
  permission?: NotificationPermission;
}

async function openBell(page: Page, options: Options = {}) {
  const state = { unread: options.unread ?? VARIED, fail: Boolean(options.fail), patches: [] as unknown[], reads: 0 };
  const theme = options.theme ?? 'dark';
  const palette = options.palette ?? 'azul';
  await hideDevOverlay(page);
  await page.addInitScript(
    ([mode, key, permission]) => {
      localStorage.setItem('theme', mode);
      localStorage.setItem('theme-palette', key);
      if (permission) Object.defineProperty(Notification, 'permission', { get: () => permission });
    },
    [theme, palette, options.permission ?? '']
  );
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/auth/session') return route.fulfill({ json: { user: { ...USER, colorScheme: theme, themePalette: palette }, expires: '2099-01-01T00:00:00Z' } });
    if (url.pathname === '/api/notifications/read') {
      state.patches.push(request.postDataJSON());
      return state.fail ? route.fulfill({ status: 500, json: {} }) : route.fulfill({ json: { success: true } });
    }
    if (url.pathname === '/api/notifications') {
      state.reads += 1;
      if (state.fail) return route.fulfill({ status: 500, json: {} });
      const read = url.searchParams.get('status') === 'read';
      return route.fulfill({ json: read ? { notifications: READ } : { notifications: state.unread, unreadCount: state.unread.length, hasMore: Boolean(options.hasMore) } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/process');
  const bell = page.locator('header.app-header').getByRole('button', { name: /^Notificaciones/ });
  await expect(bell).toBeEnabled();
  await bell.click();
  const panel = page.getByRole('dialog', { name: 'Notificaciones' });
  await expect(panel.getByRole('heading', { name: 'Notificaciones' })).toBeVisible();
  return { panel, bell, state };
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(400);
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent };

test.describe('Notifications panel', () => {
  test.skip(!SECRET || REMOTO, 'Requires NEXTAUTH_SECRET of the local server (CI) to sign the test session.');
  test.beforeEach(async ({ context, baseURL }) => sesion(context, baseURL!));

  test.describe('phone', () => {
    test.use(PHONE);

    test('one row per matter, by day, and the same number on the bell', async ({ page }) => {
      const { panel, bell } = await openBell(page);
      await expect(panel.getByTestId('notification-row')).toHaveCount(8);
      await expect(panel.getByRole('tab', { name: 'Sin leer (8)' })).toBeVisible();
      await expect(bell).toHaveAccessibleName('Notificaciones: 8 sin leer');
      await expect(panel.getByRole('heading', { level: 3 })).toHaveText(['Hoy', 'Ayer', 'Antes']);
      const merged = panel.getByTestId('notification-row').filter({ hasText: 'No conformidad de sistemas' });
      await expect(merged).toHaveCount(1);
      await expect(merged).toContainText('1 acción por vencer · 2 avisos · AU-0002 · 9:15');
      await expect(page.getByRole('tooltip')).toHaveCount(0);
      await expect.poll(async () => { const box = (await panel.boundingBox())!; return Math.round(box.y + box.height); }).toBe(844);
      expect(await layoutProblems(page, ['[role="dialog"]'])).toEqual([]);
      await shot(page, '1-varied');
    });

    test('marks every notice of the row after the time to undo it', async ({ page }) => {
      const { panel, state } = await openBell(page);
      await panel.getByRole('button', { name: 'Marcar como leída: No conformidad de sistemas' }).tap();
      await expect(panel.getByRole('tab', { name: 'Sin leer (7)' })).toBeVisible();
      await shot(page, '2-marked');
      await panel.getByRole('button', { name: 'Deshacer' }).tap();
      await expect(panel.getByRole('tab', { name: 'Sin leer (8)' })).toBeVisible();
      expect(state.patches).toEqual([]);

      await panel.getByRole('button', { name: 'Marcar como leída: No conformidad de sistemas' }).tap();
      await expect.poll(() => state.patches, { timeout: 10_000 }).toEqual([{ ids: [19, 15] }]);
      await expect(panel.getByRole('button', { name: 'Deshacer' })).toHaveCount(0);
    });

    test('«Marcar todas» can be undone and closing the panel sends it', async ({ page }) => {
      const { panel, bell, state } = await openBell(page);
      await panel.getByRole('button', { name: 'Marcar todas' }).tap();
      await expect(panel.getByText('Está al día')).toBeVisible();
      await panel.getByRole('button', { name: 'Deshacer' }).tap();
      await expect(panel.getByTestId('notification-row')).toHaveCount(8);
      await panel.getByRole('button', { name: 'Marcar todas' }).tap();
      await panel.getByRole('button', { name: 'Cerrar' }).tap();
      await expect.poll(() => state.patches).toEqual([{ all: true, upTo: 20 }]);
      await expect(bell).toHaveAccessibleName('Notificaciones');
    });

    test('a failed mark brings the row back', async ({ page }) => {
      const { panel, state } = await openBell(page);
      state.fail = true;
      await panel.getByRole('button', { name: /^Marcar como leída: Contrato/ }).tap();
      await expect(panel.getByRole('tab', { name: 'Sin leer (7)' })).toBeVisible();
      await expect(panel.getByRole('tab', { name: 'Sin leer (8)' })).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText('No se pudieron marcar las notificaciones')).toBeVisible();
    });

    test('a tap opens the newest notice and marks the whole row', async ({ page }) => {
      const { panel, state } = await openBell(page);
      await panel.getByText('No conformidad de sistemas').tap();
      await expect(page).toHaveURL(/view-request\?id=32/, { timeout: 45_000 });
      expect(state.patches).toEqual([{ ids: [19, 15] }]);
    });

    test('read tab, nothing new and load error', async ({ page }) => {
      const { panel, state } = await openBell(page, { fail: true });
      await expect(panel.getByText('No se pudieron cargar')).toBeVisible();
      await expect(panel.getByText('Está al día')).toHaveCount(0);
      await shot(page, '5-error');
      Object.assign(state, { fail: false, unread: [] });
      await panel.getByRole('button', { name: 'Reintentar' }).tap();
      await expect(panel.getByText('Está al día')).toBeVisible();
      await shot(page, '4-none');
      await panel.getByRole('button', { name: 'Ver las leídas' }).tap();
      await expect(panel.getByTestId('notification-row')).toHaveCount(6);
      await expect(panel.getByRole('button', { name: /^Marcar/ })).toHaveCount(0);
      expect(await layoutProblems(page, ['[role="dialog"]'])).toEqual([]);
      await shot(page, '3-read');
    });

    test('long and unknown texts fit and never a false total', async ({ page }) => {
      const { panel, bell } = await openBell(page, { unread: LONG, hasMore: true });
      await expect(panel.getByRole('tab', { name: 'Sin leer (3+)' })).toBeVisible();
      await expect(bell).toHaveAccessibleName('Notificaciones: 3+ sin leer');
      await expect(panel.getByText('Un aviso con un texto que el panel no conoce')).toBeVisible();
      expect(await layoutProblems(page, ['[role="dialog"]'])).toEqual([]);
      await shot(page, '6-long');
    });

    test('light and custom themes', async ({ page }) => {
      await openBell(page, { theme: 'light' });
      await shot(page, '9-light');
    });

    test('custom theme', async ({ page }) => {
      await openBell(page, { palette: 'custom:#b4532a:#5c7a29' });
      await shot(page, '10-theme');
    });
  });

  test.describe('desktop', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('stays a dropdown with the same rows', async ({ page }) => {
      const { panel, bell } = await openBell(page);
      expect((await panel.boundingBox())!.width).toBeLessThanOrEqual(402);
      await expect(panel.getByTestId('notification-row')).toHaveCount(8);
      await expect(page.getByRole('tooltip')).toHaveCount(0);
      await shot(page, 'desktop-dark');
      await bell.click();
      await expect(panel).toHaveCount(0);
    });

    test('light', async ({ page }) => {
      await openBell(page, { theme: 'light' });
      await shot(page, 'desktop-light');
    });
  });

  // The setting only exists where the installation has push keys (NEXT_PUBLIC_VAPID_PUBLIC_KEY).
  test.describe('push setting', () => {
    test.use(PHONE);
    for (const [name, permission] of [['7-settings', 'default'], ['8-blocked', 'denied']] as const) {
      test(`behind the gear: ${permission}`, async ({ page }) => {
        const { panel } = await openBell(page, { permission });
        const gear = panel.getByRole('button', { name: 'Ajustes de avisos' });
        test.skip((await gear.count()) === 0, 'This build has no push keys.');
        await gear.tap();
        const toggle = panel.getByRole('switch', { name: 'Notificaciones push' });
        if (permission === 'denied') {
          await expect(toggle).toBeDisabled();
          await expect(panel.getByText('Para activarlos')).toBeVisible();
        } else await expect(toggle).toBeEnabled();
        expect(await layoutProblems(page, ['[role="dialog"]'])).toEqual([]);
        await shot(page, name);
        await panel.getByRole('button', { name: 'Volver a las notificaciones' }).tap();
        await expect(panel.getByRole('tab', { name: /^Sin leer/ })).toBeVisible();
      });
    }
  });
});
