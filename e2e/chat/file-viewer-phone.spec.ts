import { expect, test, type Page } from '@playwright/test';
import { CAPTURAS, REMOTO, SECRET, USUARIO, sesion, simularChat } from './chat-simulado';

/**
 * File viewer on phones (2026-12-28): name and way back on top, named actions
 * at the bottom, pinch and double tap, and a zoom control that fades.
 */
const LONG_NAME = 'Informe_Consolidado_De_Indicadores_Con_Un_Nombre_Muy_Largo_Para_El_Celular_Y_Otra_Parte_Version_Final_2027.docx';

/** Small valid PDF with one line of text per page. */
function pdf(pages: number): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (let i = 0; i < pages; i++) {
    const lines = Array.from({ length: 24 }, (_, l) => `0 -24 Td (Linea ${l + 1} del documento de ejemplo) Tj`).join(' ');
    const stream = `BT /F1 26 Tf 72 740 Td (Pagina ${i + 1}) Tj /F1 13 Tf ${lines} ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
    );
  }
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  return Buffer.from(`${out}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
}

const FILES = [
  { id: 1, fileName: LONG_NAME, contentType: null, sizeBytes: 49_152 },
  { id: 2, fileName: 'Manual.pdf', contentType: 'application/pdf', sizeBytes: 1_258_291 },
  { id: 3, fileName: 'Presupuesto 2027.xlsx', contentType: null, sizeBytes: 18_944 },
  { id: 4, fileName: 'notas.txt', contentType: 'text/plain', sizeBytes: 2_048 },
  { id: 5, fileName: 'roto.pptx', contentType: null, sizeBytes: 30_000 },
  { id: 6, fileName: 'foto-uno.png', contentType: 'image/png', sizeBytes: 80_000 },
  { id: 7, fileName: 'foto-dos.png', contentType: 'image/png', sizeBytes: 90_000 },
].map((f) => ({ ...f, downloadUrl: `/api/chat/attachments/${f.id}` }));

const row = (n: number) => `<tr>${Array.from({ length: 9 }, (_, c) => `<td>${c === 0 ? `Rubro ${n}` : n * 1000 + c}</td>`).join('')}</tr>`;
const sheet = (name: string) => ({ nombre: name, html: `<table class="sgc-hoja" border="1">${Array.from({ length: 40 }, (_, i) => row(i + 1)).join('')}</table>` });

async function open(page: Page, { dark = false, tag = false } = {}) {
  await page.addInitScript(
    ([scheme, withTag]) => {
      localStorage.setItem('theme', scheme);
      if (!withTag) return;
      // Same box as the tag of the test environment.
      document.addEventListener('DOMContentLoaded', () => {
        const strip = document.createElement('div');
        strip.setAttribute('data-environment-tag', '');
        strip.style.cssText = 'position:fixed;inset:0 0 auto;height:3px;background:#F59F00;z-index:10000;pointer-events:none';
        strip.innerHTML =
          '<span style="position:absolute;top:3px;left:50%;transform:translateX(-50%);padding:1px 10px 2px;border-radius:0 0 6px 6px;background:#F59F00;color:#1f1300;font-size:10px;font-weight:700;line-height:14px">PRUEBAS</span>';
        setTimeout(() => document.body.appendChild(strip), 1500);
      });
    },
    [dark ? 'dark' : 'light', tag ? '1' : ''] as const
  );
  await simularChat(page, { oscuro: dark });
  await page.route(/\/api\/chat\/conversations\/\d+\/messages(\?|$)/, (r) =>
    r.fulfill({
      json: {
        messages: [
          {
            id: 1990,
            role: 'user',
            body: 'Archivos de ejemplo.',
            createdAt: new Date().toISOString(),
            deliveredAt: null,
            readAt: null,
            attachments: FILES,
            author: { kind: 'user', id: USUARIO.id, name: USUARIO.name, avatarUrl: null },
            replyTo: null,
          },
        ],
        hasMore: false,
        nextCursor: null,
        reactionCursor: 50,
      },
    })
  );
  await page.route(/\/api\/chat\/attachments\/\d+(\?|$)/, (r) =>
    r.request().url().includes('inline')
      ? r.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#2f7d6b"/><circle cx="400" cy="300" r="180" fill="#f2c14e"/></svg>',
        })
      : r.fulfill({ body: 'contenido', headers: { 'Content-Type': 'text/plain', 'Content-Disposition': 'attachment; filename="archivo.txt"' } })
  );
  await page.route(/\/api\/chat\/attachments\/\d+\/vista/, (r) => {
    const id = Number(/attachments\/(\d+)/.exec(r.request().url())![1]);
    if (id === 5) return r.fulfill({ status: 502, json: { error: 'No se pudo preparar la vista previa de este archivo.' } });
    if (id === 4) return r.fulfill({ contentType: 'text/plain', body: 'Una nota corta que se lee en el celular.\n'.repeat(60) });
    if (id === 3 && !r.request().url().includes('como=pdf')) {
      return r.fulfill({ json: { css: '', hojas: ['Resumen', 'Detalle por mes', 'Proveedores', 'Supuestos'].map(sheet) } });
    }
    return r.fulfill({ contentType: 'application/pdf', body: pdf(id === 1 ? 2 : 5) });
  });
  await page.goto('/process/chat?agent=horus');
  await expect(page.getByTestId('chat-file-card')).toHaveCount(5);
  // The badge of the development server covers the actions.
  await page.addStyleTag({ content: 'nextjs-portal { display: none }' });
}

const view = (page: Page, name: string) => page.getByRole('button', { name: `Ver ${name}` }).last().click();
const zoomText = (page: Page) => page.getByTestId('chat-visor-zoom').locator('.viewer-zoom__value');
const shot = async (page: Page, name: string) => {
  if (!CAPTURAS) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${CAPTURAS}/${name}.png` });
};
const drawn = (page: Page) => expect(page.locator('canvas[data-ready]').first()).toBeVisible();

async function touch(page: Page, steps: [number, number][][]) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: [number, number][]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await send('touchStart', steps[0]);
  for (const points of steps.slice(1)) await send('touchMove', points);
  await send('touchEnd', []);
}
const pinchOut = (page: Page) =>
  touch(
    page,
    Array.from({ length: 6 }, (_, i): [number, number][] => [
      [180, 380 - i * 10],
      [180, 420 + i * 10],
    ])
  );

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

test.describe('phone 390', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

  for (const dark of [true, false]) {
    test(`Word, PDF and Excel (${dark ? 'dark' : 'light'})`, async ({ page }) => {
      const mode = dark ? 'dark' : 'light';
      await open(page, { dark, tag: true });
      await view(page, LONG_NAME);
      await drawn(page);
      const top = page.getByTestId('chat-visor-barra');
      await expect(top).toContainText('Word · 48 KB');
      await expect(top.locator('.viewer-top__name')).toHaveText(/….*2027\.docx$/);
      await expect(top.getByRole('heading', { name: LONG_NAME })).toBeVisible();
      await expect(page.locator('[data-environment-tag]')).toBeAttached();
      expect((await top.locator('.viewer-top__name').boundingBox())!.y).toBeGreaterThanOrEqual(20);
      await expect(page.getByTestId('chat-visor-pagina-actual')).toHaveText('1 de 2');
      await shot(page, `390-word-${mode}`);
      await page.getByRole('button', { name: 'Volver', exact: true }).click();
      await expect(top).toHaveCount(0);

      await view(page, 'Manual.pdf');
      await drawn(page);
      await page.getByTestId('chat-visor-pdf').evaluate((el) => (el.scrollTop = el.scrollHeight * 0.42));
      await expect(page.getByTestId('chat-visor-pagina-actual')).toHaveText('3 de 5');
      await shot(page, `390-pdf-${mode}`);
      await page.getByRole('button', { name: 'Volver', exact: true }).click();

      await view(page, 'Presupuesto 2027.xlsx');
      await expect(page.getByRole('tab')).toHaveCount(4);
      await expect(page.getByTestId('chat-visor-hoja')).toBeVisible();
      await shot(page, `390-excel-${mode}`);
      await page.getByText('PDF', { exact: true }).last().click();
      await expect(page.getByTestId('chat-visor-pagina-actual')).toHaveText('1 de 5');
    });
  }

  test('pinch, double tap and the control that fades', async ({ page }) => {
    await open(page);
    await view(page, 'Manual.pdf');
    await drawn(page);
    const control = page.getByTestId('chat-visor-zoom');
    await expect(control).toHaveCSS('opacity', '0');
    const before = (await page.locator('.viewer-page').first().boundingBox())!.width;
    await pinchOut(page);
    await expect(control).toHaveCSS('opacity', '1');
    const zoomed = parseInt((await zoomText(page).textContent())!, 10);
    expect(zoomed).toBeGreaterThan(200);
    expect((await page.locator('.viewer-page').first().boundingBox())!.width).toBeCloseTo((before * zoomed) / 100, 0);
    // The page itself did not zoom: the actions are still on screen.
    expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1);
    await shot(page, '390-pdf-zoom');
    await control.locator('button').last().click();
    await expect(control).toHaveCSS('opacity', '0', { timeout: 6000 });

    await touch(page, [[[180, 400]]]);
    await touch(page, [[[180, 400]]]);
    await expect(zoomText(page)).toHaveText('100 %');
    await touch(page, [[[180, 400]]]);
    await touch(page, [[[180, 400]]]);
    await expect(zoomText(page)).toHaveText('200 %');

    const slider = page.getByRole('slider', { name: 'Zoom' });
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuetext', '225 %');
  });

  test('text and Excel zoom, images move sideways', async ({ page }) => {
    await open(page);
    await view(page, 'notas.txt');
    await expect(page.getByTestId('chat-visor-texto')).toContainText('Una nota corta');
    await pinchOut(page);
    await expect(zoomText(page)).not.toHaveText('100 %');
    await shot(page, '390-text');
    await page.getByRole('button', { name: 'Volver', exact: true }).click();

    await view(page, 'Presupuesto 2027.xlsx');
    await page.waitForTimeout(3200);
    const control = page.getByTestId('chat-visor-zoom');
    await expect(control).toHaveCSS('opacity', '1');
    await control.locator('button').first().click();
    await expect(zoomText(page)).toHaveText('75 %');
    await page.getByRole('button', { name: 'Volver', exact: true }).click();

    await view(page, 'foto-uno.png');
    const count = page.getByTestId('chat-visor-contador');
    await expect(count).toHaveText('1 de 2');
    await shot(page, '390-image');
    await touch(page, [[[300, 400]], [[240, 400]], [[180, 402]], [[120, 402]]]);
    await expect(count).toHaveText('2 de 2');
    await page.getByRole('button', { name: 'Anterior' }).click();
    await expect(count).toHaveText('1 de 2');
    await pinchOut(page);
    await expect(zoomText(page)).not.toHaveText('100 %');
  });

  test('share sheet, download and error', async ({ page }) => {
    await open(page);
    await view(page, 'roto.pptx');
    await expect(page.getByTestId('chat-visor-error')).toBeVisible();
    await shot(page, '390-error');
    const download = page.waitForEvent('download');
    await page.getByTestId('chat-visor-descargar').click();
    expect((await download).url()).toContain('/api/chat/attachments/5');
    await page.getByTestId('chat-visor-compartir').click();
    await expect(page.getByRole('button', { name: 'Enviar a un chat' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Compartir fuera de / })).toBeVisible();
    await shot(page, '390-share');
    await page.route('**/reenviar', (r) => r.fulfill({ json: { destinos: [] } }));
    await page.getByRole('button', { name: 'Enviar a un chat' }).click();
    await expect(page.getByRole('dialog', { name: /Reenviar roto/ })).toBeVisible();
  });
});

test.describe('installed iPhone app', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  });
  test('download and share outside use the system sheet', async ({ page }) => {
    await page.addInitScript(() => {
      const shared: string[] = [];
      Object.defineProperty(navigator, 'standalone', { value: true });
      Object.defineProperty(navigator, 'canShare', { value: () => true });
      Object.defineProperty(navigator, 'share', { value: async (data: ShareData) => void shared.push(data.files![0].name) });
      Object.assign(window, { sharedFiles: shared });
    });
    await open(page);
    await view(page, 'Manual.pdf');
    const shared = () => page.evaluate(() => (window as unknown as { sharedFiles: string[] }).sharedFiles);
    await page.getByTestId('chat-visor-descargar').click();
    await expect.poll(shared).toEqual(['Manual.pdf']);
    await page.getByTestId('chat-visor-compartir').click();
    await page.getByRole('button', { name: /^Compartir fuera de / }).click();
    await expect.poll(shared).toEqual(['Manual.pdf', 'Manual.pdf']);
    await expect(page.getByTestId('chat-visor-barra')).toBeVisible();
  });
});

test.describe('phone 320', () => {
  test.use({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  test('fits at 320 px with 44 px targets', async ({ page }) => {
    await open(page, { dark: true, tag: true });
    for (const [name, label] of [
      [LONG_NAME, 'word'],
      ['Presupuesto 2027.xlsx', 'excel'],
      ['foto-uno.png', 'image'],
    ]) {
      await view(page, name);
      if (label === 'word') await drawn(page);
      await shot(page, `320-${label}`);
      const problems = await page.locator('.chat-visor__cuerpo').evaluate((body) => {
        const found: string[] = [];
        if (document.documentElement.scrollWidth > window.innerWidth) found.push('page scrolls sideways');
        body.querySelectorAll<HTMLElement>('.viewer-top__back, .viewer-actions__button, .viewer-pill__button').forEach((el) => {
          const b = el.getBoundingClientRect();
          if (b.height < 44 || b.width < 44) found.push(`small: ${el.className}`);
          if (b.left < 0 || b.right > window.innerWidth || b.bottom > window.innerHeight) found.push(`outside: ${el.className}`);
        });
        return found;
      });
      expect(problems).toEqual([]);
      await page.getByRole('button', { name: 'Volver', exact: true }).click();
    }
  });
});

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 860 } });
  test('keeps its bar and its zoom', async ({ page }) => {
    await open(page);
    await view(page, 'Manual.pdf');
    await expect(page.getByTestId('sgc-visor-pagina')).toHaveCount(5);
    await expect(page.locator('.viewer-top, .viewer-actions, .viewer-floating')).toHaveCount(0);
    await page.getByRole('button', { name: 'Acercar' }).click();
    await expect(page.getByTestId('chat-visor-barra')).toContainText('150 %');
    await page.getByTestId('chat-visor-compartir').click();
    await expect(page.getByRole('menuitem', { name: 'Enviar a un chat' })).toBeVisible();
    await shot(page, 'desktop-pdf');
  });
});
