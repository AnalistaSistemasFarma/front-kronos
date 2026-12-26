import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { hideDevOverlay, layoutProblems } from '../fixtures/phone-layout';

/**
 * Panels that open from the header, on phones: none may be wider than the screen, whether empty,
 * with very long texts or with many items. Signed session and simulated API: no database.
 * HEADER_SHOTS=<folder> also saves a picture of every panel.
 */
const SHOTS = process.env.HEADER_SHOTS;
const LONG = 'Solicitud con un título muy largo y_una_palabra_sin_espacios_que_no_se_puede_partir_en_ninguna_parte_0123456789';
const USER = { id: 'u-1', name: 'Persona Con Un Nombre Bastante Largo', email: 'persona@example.com', role: 'user', themePalette: 'azul' };
const NOW = new Date(Date.now() - 5 * 60_000).toISOString();
const COMPANY = { idCompany: 1, companyName: 'Empresa de prueba con un nombre largo', isPrimary: true };

type Content = 'empty' | 'long' | 'many';
const COUNT: Record<Content, number> = { empty: 0, long: 1, many: 40 };

function api(content: Content): Record<string, unknown> {
  const list = <T,>(make: (i: number) => T) => Array.from({ length: COUNT[content] }, (_, i) => make(i + 1));
  const title = (i: number) => (content === 'long' ? LONG : `Elemento ${i}`);
  const agent = (i: number) => ({ idAgent: i, code: `agent-${i}`, displayName: title(i), sortOrder: i, handle: `@agent_${i}`, avatarUrl: null, avatarVersion: null, description: LONG, companies: [COMPANY], busy: false });
  return {
    '/api/notifications': {
      notifications: list((i) => ({ id: i, title: title(i), body: LONG, url: '/process/request-general/view-request?id=1', read_at: null, created_at: NOW })),
      unreadCount: COUNT[content],
    },
    '/api/formacion/pendientes': {
      // The icon only shows up with something pending.
      total: Math.max(1, COUNT[content]),
      items: list((i) => ({ id: i, courseId: i, materialId: i, titulo: title(i), material: title(i), mensaje: LONG, divulgadoAt: NOW })), // english-check-ignore: field names of the API
    },
    '/api/meetings/recent': {
      enabled: true,
      meetings: list((i) => ({ id: `m${i}`, subject: title(i), start: NOW, end: NOW, scheduledMinutes: 30, organizerName: LONG, isOrganizer: i % 2 === 0, attendees: 3, online: true, recurring: false, private: false, webLink: null, icalUid: null })),
    },
    '/api/proyectos/no-leidos': {
      noLeidos: COUNT[content],
      mensajes: COUNT[content],
      items: list((i) => ({ idProject: i, projectName: title(i), idConversation: i, conversationTitle: title(i), agent: { code: 'one', displayName: 'Asistente' }, noLeidos: 1200, ultimo: { idMessage: i, autor: title(i), autorTipo: 'persona', fragmento: LONG, createdAt: NOW } })), // english-check-ignore: field names of the API
    },
    '/api/correo/no-leidos': { noLeidos: 1200 },
    '/api/dashboards/acceso': { dashboards: ['venta-diaria', 'gestion-comercial', 'my-dashboards'] },
    '/api/chat/access': { canUseChat: true, canBroadcast: true, canViewAgentControls: true, canCreateGroups: true, canMessagePeople: true, companies: [COMPANY], agents: [agent(1), ...list(agent).slice(1)] },
    '/api/chat/conversations': {
      conversations: list((i) => ({
        id: i, kind: 'group', title: title(i), createdAt: NOW, updatedAt: NOW, lastMessageAt: NOW, archived: false, company: COMPANY, agent: agent(1),
        participants: [{ kind: 'user', id: USER.id, name: USER.name, avatarUrl: null, handle: null, role: 'member' }],
        lastMessage: { id: i, role: 'user', preview: LONG, createdAt: NOW }, unreadCount: 1200, agentStatus: null, agentStatuses: [],
      })),
    },
    '/api/chat/pins': { pins: [], available: true },
  };
}

async function open(page: Page, content: Content, dark = false, palette = USER.themePalette) {
  const scheme = dark ? 'dark' : 'light';
  const data = api(content);
  await hideDevOverlay(page);
  await page.addInitScript(
    ([mode, key]) => {
      localStorage.setItem('theme', mode);
      localStorage.setItem('theme-palette', key);
    },
    [scheme, palette]
  );
  await page.route('**/api/**', (r) => {
    const { pathname } = new URL(r.request().url());
    if (pathname === '/api/auth/session') return r.fulfill({ json: { user: { ...USER, themePalette: palette, colorScheme: scheme }, expires: '2099-01-01T00:00:00Z' } });
    return pathname in data ? r.fulfill({ json: data[pathname] }) : r.fulfill({ status: 404, json: {} });
  });
  await page.goto('/process');
  // Last icon to arrive: with it the header has all of them.
  await expect(page.getByTestId('header-formacion')).toBeVisible();
}

/** A panel must hide the page behind it: solid background and no transparency on it. */
async function expectSolid(page: Page, root: string, step: string) {
  await expect
    .poll(
      () =>
        page.locator(root).first().evaluate((el) => {
          const style = getComputedStyle(el);
          // `rgb(…)` is solid; `rgba(…)`, `color(… / a)` and `transparent` are not.
          return Number(style.opacity) === 1 && /^rgb\(/.test(style.backgroundColor);
        }),
      { message: `${step} has a solid background` }
    )
    .toBe(true);
}

test.describe('Panels of the header on phones', () => {
  test.skip(!SECRET || REMOTO, 'Requires NEXTAUTH_SECRET of the local server (CI) to sign the test session.');

  for (const width of [320, 360, 390, 430]) {
    for (const content of ['empty', 'long', 'many'] as const) {
      const dark = content === 'long';
      test.describe(`${width}px, ${content}`, () => {
        test.use({ viewport: { width, height: width === 320 ? 568 : 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
        test.beforeEach(async ({ context, baseURL }) => sesion(context, baseURL!));

        test('every panel fits', async ({ page }) => {
          test.setTimeout(120_000);
          await open(page, content, dark);
          const header = page.locator('header.app-header');
          const check = async (step: string, root: string, options?: { targets?: boolean }) => {
            if (SHOTS) {
              await page.waitForTimeout(350);
              mkdirSync(SHOTS, { recursive: true });
              await page.screenshot({ path: `${SHOTS}/${step}-${content}-${width}.png` });
            }
            expect.soft(await layoutProblems(page, [root], options), step).toEqual([]);
            await expectSolid(page, root, step);
          };
          const close = async (root: string) => {
            await page.keyboard.press('Escape');
            await expect(page.locator(root)).toHaveCount(0);
          };
          const dialog = '[role="dialog"]';

          await header.getByRole('button', { name: /^Notificaciones/ }).tap();
          await check('notifications', dialog);
          const list = await page.locator(dialog).boundingBox();
          expect.soft(list!.y + list!.height, 'the notifications panel ends inside the screen').toBeLessThanOrEqual(page.viewportSize()!.height);
          await page.locator(dialog).getByText('Leídas', { exact: true }).tap();
          await check('notifications-read', dialog);
          await header.getByRole('button', { name: /^Notificaciones/ }).tap();
          await expect(page.locator(dialog)).toHaveCount(0);

          await header.getByTestId('header-formacion').tap();
          await check('training', dialog);
          await header.getByTestId('header-formacion').tap();
          await expect(page.locator(dialog)).toHaveCount(0);

          await header.getByRole('button', { name: 'Menú de usuario' }).tap();
          await check('user-menu', '[role="menu"]', { targets: false });
          await close('[role="menu"]');

          await header.getByTestId('header-reuniones').tap();
          await check('meetings', dialog, { targets: false });
          await close(dialog);

          await header.getByTestId('header-proyectos').tap();
          await check('projects', dialog, { targets: false });
          await close(dialog);

          await header.getByRole('button', { name: /^Abrir chats/ }).tap();
          await check('chats', dialog, { targets: false });
          await close(dialog);

          await header.getByRole('button', { name: 'Abrir menú' }).tap();
          await page.locator('#mobile-menu').getByRole('button', { name: 'Dashboard' }).tap();
          await check('side-menu', '#mobile-menu', { targets: false });
          await page.getByRole('button', { name: 'Cerrar menú' }).first().tap();
        });
      });
    }
  }

  // The user menu over the page title, with the default and a custom theme.
  test.describe('user menu', () => {
    test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    test.beforeEach(async ({ context, baseURL }) => sesion(context, baseURL!));

    for (const [name, palette] of [
      ['default', 'azul'],
      ['custom', 'custom:#b4532a:#5c7a29'],
    ]) {
      for (const dark of [false, true]) {
        test(`is solid: ${name} theme, ${dark ? 'dark' : 'light'}`, async ({ page }) => {
          await open(page, 'empty', dark, palette);
          await page.getByRole('button', { name: 'Menú de usuario' }).tap();
          await expectSolid(page, '[role="menu"]', 'user menu');
          const surface = await page.evaluate(() => {
            const probe = document.body.appendChild(document.createElement('i'));
            probe.style.background = 'var(--app-surface)';
            const color = getComputedStyle(probe).backgroundColor;
            probe.remove();
            return color;
          });
          await expect(page.locator('[role="menu"]')).toHaveCSS('background-color', surface);
          if (SHOTS) {
            await page.waitForTimeout(350);
            mkdirSync(SHOTS, { recursive: true });
            await page.screenshot({ path: `${SHOTS}/user-menu-${name}-${dark ? 'dark' : 'light'}.png` });
          }
        });
      }
    }
  });
});
