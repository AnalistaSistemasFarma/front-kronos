import { expect, test, type Page } from '@playwright/test';
import { CAPTURAS, REMOTO, SECRET, USUARIO, sesion } from './chat-simulado';

/**
 * Chat list on phones (2026-12-25): one «+», «Opciones» with named tools and the bottom tab bar.
 * Signed session and simulated inbox, like the other chat e2e.
 */
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const DAY = 60 * 24;
const company = { idCompany: 3, companyName: 'ONE LATAM PHARMA', isPrimary: true };
const agents = ['Orus', 'Cali', 'Mark', 'Nancy', 'Troy', 'Vision'].map((displayName, i) => ({
  idAgent: i + 1,
  code: displayName.toLowerCase(),
  displayName,
  sortOrder: i,
  handle: `@${displayName.toLowerCase()}_gss_bot`,
  avatarUrl: null,
  avatarVersion: null,
  description: 'Asistente de inteligencia artificial de la organización',
  companies: [company],
  busy: false,
}));
const thread = (id: number, kind: string, name: string, min: number, unreadCount: number) => ({
  id,
  kind,
  title: kind === 'group' ? name : null,
  createdAt: ago(min),
  updatedAt: ago(min),
  lastMessageAt: ago(min),
  archived: false,
  company: kind === 'group' ? company : null,
  agent: agents[0],
  participants: [
    { kind: 'user', id: USUARIO.id, name: USUARIO.name, avatarUrl: null, handle: null, role: 'member' },
    { kind: 'user', id: `p${id}`, name, avatarUrl: null, handle: null, role: 'member' },
  ],
  lastMessage: { id: id * 10, role: 'user', preview: 'Quedo atento a la respuesta del informe', createdAt: ago(min) },
  unreadCount,
  agentStatus: null,
  agentStatuses: [],
});

// A brown page with green buttons: the accent must come from the theme, not from fixed colors.
const DARK_THEME = { colorScheme: 'dark', themePalette: 'custom:#b4532a:#5c7a29' };

async function open(page: Page, dark = false, canCreate = true, personal: { displayName: string; avatarUrl?: string } | null = null) {
  if (dark) {
    await page.addInitScript((palette) => {
      localStorage.setItem('theme', 'dark');
      localStorage.setItem('theme-palette', palette);
    }, DARK_THEME.themePalette);
  }
  await page.route('**/api/auth/session', (r) =>
    r.fulfill({ json: { user: { ...USUARIO, ...(dark ? DARK_THEME : { colorScheme: 'light' }) }, expires: '2099-01-01T00:00:00Z' } })
  );
  await page.route('**/api/chat/access', (r) =>
    r.fulfill({
      json: {
        canUseChat: true,
        canBroadcast: canCreate,
        canCreateGroups: canCreate,
        canMessagePeople: canCreate,
        companies: [company],
        agents: personal ? agents.map((a, i) => (i === 2 ? { ...a, ...personal, personal: true } : a)) : agents,
      },
    })
  );
  await page.route('**/api/chat/conversations', (r) =>
    r.fulfill({
      json: {
        conversations: [
          thread(201, 'people', 'Juan Fonseca', 5, 2),
          thread(202, 'people', 'Cristian Baldion', DAY * 40, 0),
          thread(301, 'group', 'SISTEMAS', DAY * 60, 0),
          ...(personal ? [{ ...thread(101, 'direct', 'Laura', 9, 3), agent: agents[2] }] : []),
        ],
      },
    })
  );
  await page.route('**/api/chat/pins', (r) => r.fulfill({ json: { pins: ['agent:1'], available: true } }));
  await page.route('**/api/chat/pulse**', (r) => r.fulfill({ status: 403, json: {} }));
  await page.route('**/api/correo/no-leidos', (r) => r.fulfill({ json: { noLeidos: 4 } }));
  await page.route('**/api/proyectos/no-leidos**', (r) => r.fulfill({ json: { noLeidos: 1, mensajes: 1, items: [] } }));
  await page.route('**/api/meetings/recent', (r) => r.fulfill({ json: { enabled: true, meetings: [] } }));
  await page.goto('/process/chat');
  await expect(page.getByRole('heading', { name: 'Chat', exact: true })).toBeVisible();
}

const shot = async (page: Page, name: string) => {
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/${name}.png` });
};

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  for (const dark of [true, false]) {
    test(`one «+» with both flows and named options (${dark ? 'dark' : 'light'})`, async ({ page }) => {
      await open(page, dark);
      if (dark) await expect(page.locator('html')).toHaveClass(/dark/);
      const bar = page.getByTestId('phone-tab-bar');
      await expect(bar.getByRole('link', { name: 'Chat, 2 sin leer' })).toHaveAttribute('aria-current', 'page');
      await expect(bar.getByRole('link')).toHaveCount(5);
      await expect(bar.getByTestId('header-correo')).toBeVisible();
      await expect(bar.getByTestId('header-reuniones')).toBeVisible();
      await expect(page.getByTestId('mobile-history-nav')).toBeHidden();
      await expect(page.getByRole('button', { name: 'Crear un grupo' })).toBeHidden();
      await expect(page.getByRole('button', { name: /Activar modo/ })).toHaveCount(0);
      await shot(page, `phone-list-${dark ? 'dark' : 'light'}`);

      const tabs = page.getByRole('tablist', { name: 'Tipos de chat' });
      await expect(tabs.getByRole('tab')).toHaveText([/Personas$/, /Grupos$/, /Agentes$/]);
      await expect(tabs.getByRole('tab', { name: 'Personas, 2 sin leer' })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByTestId('phone-agent-tab')).toHaveCount(0);
      await tabs.getByRole('tab', { name: 'Agentes' }).click();
      await expect(page.getByRole('heading', { name: 'Anclados' })).toBeVisible();

      // The last row stays above the bar.
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      const last = await page.getByText('6 asistentes disponibles').boundingBox();
      const barBox = await bar.boundingBox();
      expect(last!.y + last!.height).toBeLessThanOrEqual(barBox!.y);
      await page.evaluate(() => window.scrollTo(0, 0));

      const plus = page.getByTestId('chat-new');
      await plus.click();
      await expect(page.getByRole('menuitem', { name: /Nuevo chat/ })).toBeVisible();
      await page.waitForTimeout(300);
      await shot(page, `phone-new-${dark ? 'dark' : 'light'}`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menuitem', { name: /Nuevo chat/ })).toBeHidden();
      await plus.click();
      await page.touchscreen.tap(60, 600);
      await expect(page.getByRole('menuitem', { name: /Nuevo chat/ })).toBeHidden();
      await expect(page).toHaveURL(/\/process\/chat$/);
      await plus.click();
      await page.waitForTimeout(250);
      await plus.click();
      await expect(page.getByRole('menuitem', { name: /Nuevo chat/ })).toBeHidden();

      await page.getByTestId('chat-options').click();
      for (const name of ['Chats anclados', 'Agente de la barra', 'Enviar a todos', 'Organigrama', 'Sonido de mensajes', 'Vista en lista']) {
        await expect(page.getByRole('menuitem', { name })).toBeVisible();
      }
      await page.waitForTimeout(300);
      await shot(page, `phone-options-${dark ? 'dark' : 'light'}`);
      await page.touchscreen.tap(60, 600);
      await expect(page.getByRole('menuitem', { name: 'Organigrama' })).toBeHidden();
      await expect(page).toHaveURL(/\/process\/chat$/);
      await page.getByTestId('chat-options').click();
      await page.getByRole('menuitem', { name: 'Sonido de mensajes' }).click();
      await expect(page.getByRole('menuitem', { name: 'Campanita' })).toBeVisible();
      await page.getByRole('menuitem', { name: 'Volver a opciones' }).click();
      await page.getByRole('menuitem', { name: 'Chats anclados' }).click();
      await expect(page.getByRole('dialog', { name: 'Chats' })).toBeVisible();
    });
  }

  test('creates from the «+», opens a chat without the bar and goes back', async ({ page }) => {
    await open(page);
    await page.getByTestId('chat-new').click();
    await page.getByRole('menuitem', { name: /Nuevo grupo/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByTestId('chat-new').click();
    await page.getByRole('menuitem', { name: /Nuevo chat/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.getByRole('tab', { name: /^Personas/ }).click();
    await page.getByRole('button', { name: 'Abrir la conversación con Juan Fonseca' }).click();
    await expect(page.getByTestId('phone-tab-bar')).toBeHidden();
    await page.getByRole('button', { name: 'Volver a las carpetas' }).click();
    await expect(page.getByTestId('phone-tab-bar')).toBeVisible();
    await expect(page.getByRole('tab', { name: /^Personas/ })).toHaveAttribute('aria-selected', 'true');
  });

  test('tabs: arrow keys, remembered choice, scroll position and search in the three', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await open(page);
    const tab = (name: RegExp) => page.getByRole('tab', { name });
    for (const name of [/^Agentes/, /^Grupos/, /^Personas/]) {
      const box = (await tab(name).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(360);
    }

    // Back from a chat: same scroll position.
    await tab(/^Agentes/).click();
    await page.evaluate(() => window.scrollTo(0, 220));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(220);
    await page.getByRole('button', { name: 'Abrir el chat con Mark' }).click();
    await page.getByRole('button', { name: 'Volver a las carpetas' }).click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(220);

    await tab(/^Agentes/).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(tab(/^Grupos/)).toBeFocused();
    await expect(page.getByRole('tabpanel', { name: 'Grupos' }).getByText('SISTEMAS')).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(tab(/^Personas/)).toHaveAttribute('aria-selected', 'true');
    await shot(page, 'phone-tab-people');
    await page.reload();
    await expect(tab(/^Personas/)).toHaveAttribute('aria-selected', 'true');

    // «s» is in names of the three kinds.
    await page.getByLabel('Buscar personas, grupos o asistentes').fill('s');
    for (const name of ['Agentes', 'Grupos', 'Personas']) await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    await expect(page.getByRole('tablist')).toHaveCount(0);
    await shot(page, 'phone-search');
    await page.getByRole('button', { name: 'Limpiar' }).click();
    await expect(tab(/^Personas/)).toHaveAttribute('aria-selected', 'true');
  });

  test('the bar stays in the main page of every tab', async ({ page }) => {
    await open(page);
    for (const { path, tab } of [
      { path: '/process', tab: 'header-inicio' },
      { path: '/process/proyectos', tab: 'header-proyectos' },
      { path: '/process/reuniones', tab: 'header-reuniones' },
      { path: '/process/correo', tab: 'header-correo' },
    ]) {
      await page.getByTestId('phone-tab-bar').getByTestId(tab).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      const bar = page.getByTestId('phone-tab-bar');
      await expect(bar.getByRole('link')).toHaveCount(5);
      await expect(bar.locator('[aria-current=page]')).toHaveCount(1);
      await expect(bar.getByTestId(tab)).toHaveAttribute('aria-current', 'page');
      await expect(page.locator('header.app-header').getByTestId(tab)).toHaveCount(0);
      await expect(page.getByTestId('mobile-history-nav')).toBeHidden();
      await page.waitForTimeout(1000);
      await shot(page, `tab-${tab}`);
    }
    // «Redactar» floats above the bar.
    const fab = page.getByTestId('correo-redactar-fab');
    if (await fab.count()) {
      const box = (await fab.boundingBox())!;
      expect(box.y + box.height).toBeLessThan((await page.getByTestId('phone-tab-bar').boundingBox())!.y);
    }
    await page.getByTestId('phone-tab-bar').getByRole('link', { name: /^Chat/ }).click();
    await expect(page.getByTestId('chat-options')).toBeVisible();
  });

  // The chat writes its address without navigating (history.replaceState); that must never cancel the tap on «Inicio».
  for (const delay of [0, 1500]) {
    test(`«Inicio» leaves the chat every time (server delay ${delay} ms)`, async ({ page }) => {
      test.setTimeout(90_000);
      await open(page);
      await page.route(/\/process\?_rsc=/, async (r) => {
        await new Promise((resolve) => setTimeout(resolve, delay));
        await r.continue();
      });
      const bar = page.getByTestId('phone-tab-bar');
      for (let round = 0; round < 4; round++) {
        // Even rounds: from the list, touched just before. Odd rounds: right after closing a conversation.
        if (round % 2 === 0) {
          await page.getByRole('tablist', { name: 'Tipos de chat' }).getByRole('tab', { name: /^Grupos/ }).click();
        } else {
          await page.goto('/process/chat/persona/201');
          await page.getByRole('button', { name: 'Volver a las carpetas' }).click();
        }
        await bar.getByTestId('header-inicio').click();
        await expect(page).toHaveURL(/\/process$/);
        await expect(bar.getByTestId('header-inicio')).toHaveAttribute('aria-current', 'page');
        await expect(page.getByTestId('chat-options')).toHaveCount(0);
        await bar.getByRole('link', { name: /^Chat/ }).click();
        await expect(page.getByTestId('chat-options')).toBeVisible();
      }
    });
  }

  test('the personal assistant has its own button between Chat and Proyectos', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await open(page, false, true, { displayName: 'Assistant With A Long Name' });
    const bar = page.getByTestId('phone-tab-bar');
    const agent = page.getByTestId('phone-agent-tab');
    await expect(agent).toHaveAccessibleName('Hablar con Assistant With A Long Name, 3 sin leer');
    // Its unread messages are not counted again on Chat.
    await expect(bar.getByRole('link', { name: 'Chat, 2 sin leer' })).toBeVisible();
    // Exactly in the center, whatever else the person has.
    const centered = async (count: number) => {
      await expect(bar.getByRole('link')).toHaveCount(count);
      for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 640 });
        const box = (await agent.boundingBox())!;
        expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThanOrEqual(1);
      }
    };
    await expect(bar.getByTestId('header-reuniones')).toBeHidden();
    await centered(5);
    await page.getByRole('button', { name: 'Abrir menú' }).click();
    await expect(page.getByTestId('menu-reuniones')).toBeVisible();
    await page.getByRole('button', { name: 'Cerrar menú' }).click();
    await agent.click();
    await expect(bar).toBeHidden();
    await page.getByRole('button', { name: 'Volver a las carpetas' }).click();
    await expect(agent).toBeVisible();
  });

  test('without the chat permission there is no Chat nor assistant in the bar', async ({ page }) => {
    await open(page, false, true, { displayName: 'Mark' });
    await page.unroute('**/api/chat/access');
    await page.route('**/api/chat/access', (r) =>
      r.fulfill({ json: { canUseChat: false, companies: [], agents: [{ ...agents[2], personal: true }] } })
    );
    await page.goto('/process/proyectos');
    const bar = page.getByTestId('phone-tab-bar');
    await expect(bar.getByTestId('header-correo')).toBeVisible();
    await expect(bar.getByRole('link')).toHaveCount(4);
    await expect(page.getByTestId('phone-agent-tab')).toHaveCount(0);
  });

  test.describe('choosing the assistant of the bar', () => {
    /** The preference as the server keeps it. */
    const withPreference = async (page: Page, value: { agent: number; hintSeen: boolean } | null) => {
      const saved = { value };
      await page.route('**/api/profile/ui-preferences', async (r) => {
        if (r.request().method() === 'PUT') {
          const body = r.request().postDataJSON() as { key: string; value: { agent: number; hintSeen: boolean } };
          if (body.key === 'phone.barAgent') saved.value = body.value;
          return r.fulfill({ json: { ok: true } });
        }
        return r.fulfill({ json: { prefs: saved.value ? { 'phone.barAgent': saved.value } : {} } });
      });
      return saved;
    };
    const longPress = async (page: Page, testId: string) => {
      const box = (await page.getByTestId(testId).boundingBox())!;
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await page.waitForTimeout(700);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };

    test('a long press opens the sheet, does not open the chat, and the choice is kept', async ({ page }) => {
      const saved = await withPreference(page, null);
      await open(page, false, true, { displayName: 'Mark' });
      const button = page.getByTestId('phone-agent-tab');
      const bar = page.getByTestId('phone-tab-bar');
      const picker = page.getByTestId('bar-agent-picker');
      await expect(page.getByTestId('bar-agent-hint')).toContainText('Mantenga oprimido');
      await shot(page, 'picker-hint');

      await longPress(page, 'phone-agent-tab');
      // The release of the finger neither chooses a row nor closes the sheet.
      await expect(picker).toBeVisible();
      await page.waitForTimeout(600);
      await expect(picker).toBeVisible();
      expect(saved.value?.agent).toBe(0);
      await expect(page).toHaveURL(/\/process\/chat$/);
      await expect(page.getByTestId('bar-agent-hint')).toHaveCount(0);
      // Automatic first, then the own one.
      const rows = picker.getByRole('listitem');
      await expect(rows).toHaveCount(agents.length + 1);
      await expect(rows.nth(0)).toContainText('Ahora es Mark');
      await expect(rows.nth(1)).toContainText('Mark');
      await shot(page, 'picker-open');

      await picker.getByRole('button', { name: 'Troy', exact: true }).click();
      await expect(picker).toBeHidden();
      await expect(button).toHaveAccessibleName('Hablar con Troy');
      // The unread messages of Mark (3) count on Chat again.
      await expect(bar.getByRole('link', { name: 'Chat, 5 sin leer' })).toBeVisible();
      await expect.poll(() => saved.value).toEqual({ agent: 5, hintSeen: true });

      await page.reload();
      await expect(button).toHaveAccessibleName('Hablar con Troy');
      await expect(page.getByTestId('bar-agent-hint')).toHaveCount(0);

      // A tap still opens the conversation, and so does «Abrir chat» of any row.
      await button.tap();
      await expect(bar).toBeHidden();
      await page.getByRole('button', { name: 'Volver a las carpetas' }).click();
      await button.dispatchEvent('contextmenu');
      await picker.getByRole('button', { name: 'Abrir chat con Cali' }).click();
      await expect(bar).toBeHidden();
      expect(saved.value?.agent).toBe(5);
    });

    test('the picture of the assistant does not start its own drag during the hold', async ({ page }) => {
      await withPreference(page, { agent: 0, hintSeen: true });
      await open(page, false, true, { displayName: 'Mark', avatarUrl: '/logo.png' });
      const picture = page.getByTestId('phone-agent-tab').locator('img');
      await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
      const box = (await picture.boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      // Less than the movement that cancels the hold, enough for a native drag to start.
      await page.mouse.move(x + 6, y, { steps: 3 });
      await expect(page.getByTestId('bar-agent-picker')).toBeVisible();
      await page.mouse.up();
      await page.waitForTimeout(600);
      await expect(page.getByTestId('bar-agent-picker')).toBeVisible();
      await expect(page).toHaveURL(/\/process\/chat$/);
    });

    test('without an own assistant, one can be chosen from «Opciones» and removed again', async ({ page }) => {
      await withPreference(page, null);
      await open(page, false, true);
      const button = page.getByTestId('phone-agent-tab');
      await expect(page.getByTestId('bar-agent-hint')).toContainText('Ponga un agente');
      await expect(button).toHaveCount(0);
      const choose = async (name: RegExp) => {
        await page.getByTestId('chat-options').click();
        await page.getByRole('menuitem', { name: 'Agente de la barra' }).click();
        await page.getByTestId('bar-agent-picker').getByRole('button', { name }).click();
      };
      await choose(/^Vision$/);
      await expect(button).toHaveAccessibleName('Hablar con Vision');
      await choose(/^Automático/);
      await expect(button).toHaveCount(0);
    });

    test('a choice that is no longer available falls back to the automatic one', async ({ page }) => {
      await withPreference(page, { agent: 999, hintSeen: true });
      await open(page, false, true, { displayName: 'Mark' });
      await expect(page.getByTestId('phone-agent-tab')).toHaveAccessibleName('Hablar con Mark, 3 sin leer');
      await expect(page.getByTestId('bar-agent-hint')).toHaveCount(0);
    });
  });

  test('the theme switch is in the profile menu', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Menú de usuario' }).click();
    await page.getByRole('menuitem', { name: 'Modo oscuro' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
  });

  test('without create permissions there is no «+»', async ({ page }) => {
    await open(page, false, false);
    await expect(page.getByTestId('chat-options')).toBeVisible();
    await expect(page.getByTestId('chat-new')).toHaveCount(0);
  });
});

test('desktop keeps its toolbar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await expect(page.getByRole('link', { name: 'Organigrama' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Crear un grupo' })).toBeVisible();
  await expect(page.getByTestId('phone-tab-bar')).toHaveCount(0);
  await expect(page.getByTestId('chat-options')).toHaveCount(0);
  await shot(page, 'desktop-list');
});
