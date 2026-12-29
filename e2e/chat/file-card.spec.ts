import { expect, test, type Page } from '@playwright/test';
import { CAPTURAS, REMOTO, SECRET, USUARIO, sesion, simularChat } from './chat-simulado';

/**
 * File card inside chat messages (2026-12-26): icon with its type, name on one
 * line with the extension visible, type and size, and «Ver» / «Descargar».
 */
const LONG_NAME = 'Transcripcion_Completa_Reunion_De_Planeacion_Con_Un_Nombre_Muy_Largo_Version_Final.txt';
const file = (id: number, fileName: string, contentType: string, sizeBytes: number) => ({
  id,
  fileName,
  contentType,
  sizeBytes,
  downloadUrl: `/api/chat/attachments/${id}`,
});
const message = (id: number, role: 'user' | 'agent', body: string, attachments: unknown[]) => ({
  id,
  role,
  body,
  createdAt: new Date(Date.now() - (2000 - id) * 60_000).toISOString(),
  deliveredAt: new Date().toISOString(),
  readAt: new Date().toISOString(),
  attachments,
  author:
    role === 'agent'
      ? { kind: 'agent', id: 1, name: 'Orus', avatarUrl: null }
      : { kind: 'user', id: USUARIO.id, name: USUARIO.name, avatarUrl: null },
  replyTo: null,
});
const MESSAGES = [
  message(1990, 'user', 'Este es el plano original.', [file(1, 'plano-bodega.dwg', 'application/octet-stream', 2_411_725)]),
  message(1992, 'agent', 'Aquí tiene las dos partes unidas en orden, en un **solo archivo** descargable.', [
    file(2, LONG_NAME, 'text/plain', 35_328),
  ]),
  message(1994, 'user', 'Gracias. Le comparto los soportes.', [
    file(3, 'Presupuesto 2027.xlsx', 'application/octet-stream', 18_944),
    file(4, 'Contrato marco.pdf', 'application/pdf', 1_258_291),
  ]),
];

async function open(page: Page, { dark = false, palette = '', person = false } = {}) {
  await page.addInitScript(
    ([scheme, value]) => {
      localStorage.setItem('theme', scheme);
      if (value) localStorage.setItem('theme-palette', value);
    },
    [dark ? 'dark' : 'light', palette]
  );
  await simularChat(page, { oscuro: dark });
  await page.route('**/api/auth/session', (r) =>
    r.fulfill({
      json: {
        user: { ...USUARIO, colorScheme: dark ? 'dark' : 'light', ...(palette ? { themePalette: palette } : {}) },
        expires: '2099-01-01T00:00:00Z',
      },
    })
  );
  await page.route(/\/api\/chat\/conversations\/\d+\/messages(\?|$)/, (r) =>
    r.fulfill({ json: { messages: [...MESSAGES].reverse(), hasMore: false, nextCursor: null, reactionCursor: 50 } })
  );
  await page.route(/\/api\/chat\/attachments\/\d+$/, (r) =>
    r.fulfill({ body: 'contenido', headers: { 'Content-Type': 'text/plain', 'Content-Disposition': 'attachment; filename="archivo.txt"' } })
  );
  await page.route(/\/api\/chat\/attachments\/\d+\/vista/, (r) => r.fulfill({ body: 'Texto de la vista previa', contentType: 'text/plain' }));
  if (person) {
    const now = new Date().toISOString();
    const thread = {
      id: 201,
      kind: 'people',
      title: null,
      createdAt: now,
      updatedAt: now,
      lastMessageAt: now,
      archived: false,
      company: null,
      agent: null,
      participants: [
        { kind: 'user', id: USUARIO.id, name: USUARIO.name, avatarUrl: null, handle: null, role: 'member' },
        { kind: 'user', id: 'p201', name: 'Persona De Prueba', avatarUrl: null, handle: null, role: 'member' },
      ],
      lastMessage: null,
      unreadCount: 0,
      agentStatus: null,
      agentStatuses: [],
    };
    await page.route('**/api/chat/conversations', (r) => r.fulfill({ json: { conversations: [thread] } }));
    await page.route(/\/api\/chat\/conversations\/\d+$/, (r) => r.fulfill({ json: { conversation: thread } }));
    await page.goto('/process/chat');
    await page.getByRole('tab', { name: /^Personas/ }).click();
    await page.getByRole('button', { name: 'Abrir la conversación con Persona De Prueba' }).click();
  } else {
    await page.goto('/process/chat?agent=horus');
  }
  await expect(page.getByTestId('chat-file-card')).toHaveCount(4);
}

const shot = async (page: Page, name: string) => {
  if (!CAPTURAS) return;
  // Next's development badge covers the composer.
  await page.addStyleTag({ content: 'nextjs-portal { display: none }' });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${CAPTURAS}/${name}.png` });
};
const card = (page: Page, name: string) => page.getByRole('group', { name: `Archivo ${name}` });

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

for (const screen of [
  { name: 'phone', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
  { name: 'desktop', use: { viewport: { width: 1280, height: 860 } } },
]) {
  test.describe(screen.name, () => {
    test.use(screen.use);
    for (const dark of [true, false]) {
      test(`cards, types and buttons (${dark ? 'dark' : 'light'})`, async ({ page }) => {
        await open(page, { dark });
        const text = card(page, LONG_NAME);
        await expect(text).toContainText('Texto TXT · 34,5 KB');
        await expect(text.getByText('nal.txt')).toBeVisible();
        await expect(text.getByRole('button', { name: `Ver ${LONG_NAME}` })).toBeVisible();
        await expect(card(page, 'Presupuesto 2027.xlsx')).toContainText('Excel · 18,5 KB');
        await expect(card(page, 'Contrato marco.pdf')).toContainText('PDF · 1,2 MB');

        const plan = card(page, 'plano-bodega.dwg');
        await expect(plan).toContainText('Archivo DWG · 2,3 MB');
        await expect(plan.getByRole('button')).toHaveCount(0);
        const planBox = (await plan.boundingBox())!;
        const only = (await plan.getByTestId('chat-file-download').boundingBox())!;
        expect(only.width).toBeGreaterThan(planBox.width - 24);
        await shot(page, `${screen.name}-${dark ? 'dark' : 'light'}`);
        if (CAPTURAS) {
          await page.locator('.chat-thread').first().evaluate((el) => {
            const box = el.closest<HTMLElement>('.chat-thread')!;
            [box, ...box.querySelectorAll<HTMLElement>('*')].forEach((node) => {
              if (node.scrollHeight > node.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(node).overflowY)) node.scrollTop = 0;
            });
          });
          await shot(page, `${screen.name}-${dark ? 'dark' : 'light'}-no-preview`);
        }
      });
    }

    test('«Ver» opens the viewer and «Descargar» downloads the file', async ({ page }) => {
      await open(page);
      const text = card(page, LONG_NAME);
      await text.getByRole('button', { name: /^Ver/ }).click();
      await expect(page.getByTestId('chat-visor-area')).toContainText('Texto de la vista previa');
      await page.getByTestId('chat-visor-cerrar').click();
      const download = page.waitForEvent('download');
      await text.getByTestId('chat-file-download').click();
      expect((await download).url()).toContain('/api/chat/attachments/2');
      await expect(page).toHaveURL(/\/process\/chat/);
    });
  });
}

test.describe('narrow phone', () => {
  test.use({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

  test('nothing overflows at 320 px and the buttons keep 44 px', async ({ page }) => {
    await open(page, { dark: true, palette: 'custom:#b4532a:#5c7a29' });
    await shot(page, 'phone-320-custom');
    const problems = await page.getByTestId('chat-file-card').evaluateAll((cards) =>
      cards.flatMap((el) => {
        const outer = el.getBoundingClientRect();
        const found: string[] = [];
        if (outer.left < 0 || outer.right > window.innerWidth) found.push('card outside the screen');
        el.querySelectorAll<HTMLElement>('.chat-file__button, .chat-file__name-end').forEach((node) => {
          const box = node.getBoundingClientRect();
          if (box.right > outer.right || node.scrollWidth > node.clientWidth + 1) found.push(`overflow: ${node.textContent}`);
          if (node.classList.contains('chat-file__button') && box.height < 44) found.push('short button');
        });
        return found;
      })
    );
    expect(problems).toEqual([]);
  });
});

test.describe('states and gestures on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

  for (const dark of [true, false]) {
    test(`same card in a chat with a person (${dark ? 'dark' : 'light'})`, async ({ page }) => {
      await open(page, { dark, person: true });
      await expect(card(page, 'Contrato marco.pdf').getByRole('button')).toHaveText('Ver');
      await shot(page, `phone-person-${dark ? 'dark' : 'light'}`);
    });
  }

  test('a file on its way, or that failed, says so and has no buttons', async ({ page }) => {
    await open(page);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/api\/chat\/conversations\/\d+\/messages$/, async (r) => {
      if (r.request().method() !== 'POST') return r.fallback();
      await held;
      return r.fulfill({ status: 500, json: { error: 'No se pudo guardar.' } });
    });
    await page.locator('input[type=file]').first().setInputFiles({ name: 'acta.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
    await page.getByRole('button', { name: /^Enviar/ }).last().click();
    const sent = card(page, 'acta.pdf');
    await expect(sent).toContainText('PDF · Enviando…');
    await expect(sent.getByTestId('chat-file-download')).toHaveCount(0);
    release();
    await expect(sent).toContainText('PDF · No enviado');
    await shot(page, 'phone-failed');
  });

  test('a long press on the card opens the message sheet and does not download', async ({ page }) => {
    await open(page);
    let downloads = 0;
    page.on('download', () => (downloads += 1));
    const button = card(page, 'Contrato marco.pdf').getByTestId('chat-file-download');
    // The touch goes to fixed coordinates: wait until the thread stops moving under them.
    const place = async () => JSON.stringify(await button.boundingBox());
    let last = '';
    await expect
      .poll(
        async () => {
          const before = last;
          last = await place();
          return last === before;
        },
        { intervals: [300] }
      )
      .toBe(true);
    const box = JSON.parse(last) as { x: number; y: number; width: number; height: number };
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    // The finger stays down until the sheet answers, however slow the machine is.
    const sheet = page.getByTestId('chat-hoja-mensaje');
    await expect(sheet).toBeVisible();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    // Time for a late click to arrive: it must neither download, nor close the sheet, nor press one of its actions.
    await page.waitForTimeout(500);
    await expect(sheet).toBeVisible();
    expect(downloads).toBe(0);
  });
});

test.describe('app installed on an iPhone', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  });

  test('«Descargar» opens the system sheet and stays in the chat', async ({ page }) => {
    await page.addInitScript(() => {
      const shared: string[] = [];
      let calls = 0;
      Object.defineProperty(navigator, 'standalone', { value: true });
      Object.defineProperty(navigator, 'canShare', { value: () => true });
      Object.defineProperty(navigator, 'share', {
        value: async (data: ShareData) => {
          calls += 1;
          // The first tap expired while the file was loading, as Safari does.
          if (calls === 1) throw new DOMException('expired', 'NotAllowedError');
          shared.push(data.files![0].name);
        },
      });
      Object.assign(window, { sharedFiles: shared });
    });
    await open(page);
    const button = card(page, 'Contrato marco.pdf').getByTestId('chat-file-download');
    await button.click();
    await expect(button).toHaveText('Guardar');
    await button.click();
    await expect(button).toHaveText('Descargar');
    expect(await page.evaluate(() => (window as unknown as { sharedFiles: string[] }).sharedFiles)).toEqual(['Contrato marco.pdf']);
    await expect(page).toHaveURL(/\/process\/chat/);
  });
});
