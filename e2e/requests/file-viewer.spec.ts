import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { samplePdf } from '../fixtures/sample-pdf';
import { openDetail, shotDetail } from './detail-mock';

/** Files of a request in the phone viewer of the chat. Everything is simulated. */
const FILES = [
  { id: 'f-1', name: 'Contrato de aseo sede norte.docx', size: 640_000, webUrl: 'https://example.com/1' },
  { id: 'f-2', name: 'Cotizacion.xlsx', size: 24_000, webUrl: 'https://example.com/2' },
  { id: 'f-3', name: 'Acta.pdf', size: 90_000, webUrl: 'https://example.com/3' },
  { id: 'f-4', name: 'borrador.docx', size: 9_000, webUrl: 'https://example.com/4' },
];
const asked: string[] = [];
const fileAnswer = (query: URLSearchParams) => {
  asked.push(query.toString());
  const id = query.get('fileId');
  if (id === 'f-4') return { status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'Este Word está en preparación: solo quien lo prepara puede descargarlo.' }) };
  if (id === 'f-2' && !query.has('como')) { // english-check-ignore: chat viewer contract
    const rows = Array.from({ length: 12 }, (_, i) => `<tr><td>Rubro ${i + 1}</td><td>${(i + 1) * 1000}</td></tr>`).join('');
    return { contentType: 'application/json', body: JSON.stringify({ hojas: [{ nombre: 'Precios', html: `<table class="sgc-hoja" border="1">${rows}</table>` }], css: '', formulasSinCalcular: 0 }) }; // english-check-ignore: chat viewer contract
  }
  return { contentType: 'application/pdf', body: samplePdf(3) };
};

test.skip(!SECRET || REMOTO, 'needs a local session');
test.beforeEach(async ({ context, baseURL }) => {
  asked.length = 0;
  await sesion(context, baseURL!);
});

const viewer = (page: Page) => page.getByRole('dialog').filter({ has: page.getByTestId('chat-visor-barra') });

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  for (const target of ['request', 'task'] as const) {
    test(`Word, Excel and PDF open without leaving the ${target}`, async ({ page }) => {
      await openDetail(page, target, { files: FILES, fileAnswer, dark: target === 'task' });
      const open = page.getByRole('button', { name: 'Abrir Contrato de aseo sede norte.docx' });
      await open.scrollIntoViewIfNeeded();
      expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await shotDetail(page, `files-${target}`);
      const address = page.url();
      await open.click();
      await expect(viewer(page).getByTestId('chat-visor-pagina-actual')).toContainText('de 3');
      expect(asked[0]).toContain('preview=1');
      expect(asked.join()).not.toContain('download=1');
      await expect(viewer(page).getByText('Compartir')).toHaveCount(0);
      await expect(viewer(page).getByTestId('chat-visor-descargar')).toHaveAttribute('href', /attachment-file.*download=1/);
      await shotDetail(page, `viewer-word-${target}`);
      await viewer(page).getByRole('button', { name: 'Volver' }).click();
      await expect(viewer(page)).toHaveCount(0);

      await page.getByRole('button', { name: 'Abrir Cotizacion.xlsx' }).click();
      await expect(viewer(page).frameLocator('iframe').first().getByText('Rubro 1', { exact: true })).toBeVisible();
      await shotDetail(page, `viewer-excel-${target}`);
      await viewer(page).getByText('PDF', { exact: true }).click();
      await expect(viewer(page).getByTestId('chat-visor-pagina-actual')).toContainText('de 3');
      await viewer(page).getByRole('button', { name: 'Volver' }).click();

      await page.getByRole('button', { name: 'Ver en línea Acta.pdf' }).click();
      await expect(viewer(page).getByTestId('chat-visor-pagina-actual')).toContainText('de 3');
      await viewer(page).getByRole('button', { name: 'Volver' }).click();
      expect(page.url()).toBe(address);
    });

    test(`a restricted request keeps the secure viewer (${target})`, async ({ page }) => {
      const files = FILES.slice(0, 3).map(({ webUrl: _link, ...file }) => (void _link, file));
      await openDetail(page, target, { files, fileAnswer, viewOnly: true });
      await page.getByRole('button', { name: 'Ver Acta.pdf' }).click();
      await expect(page.getByRole('dialog').locator('canvas').first()).toBeVisible();
      await expect(page.getByRole('dialog').getByText('Descargar')).toHaveCount(0);
      await expect(page.getByTestId('chat-visor-barra')).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^Abrir .*\.(docx|xlsx|pdf)$/ })).toHaveCount(0);
      await expect(page.getByText('Solo consulta', { exact: true })).toHaveCount(2);
      expect(asked.join()).not.toMatch(/preview=1|download=1/);
      await shotDetail(page, `secure-${target}`);
    });
  }

  test('a refusal shows the reason of the server', async ({ page }) => {
    await openDetail(page, 'request', { files: FILES, fileAnswer });
    await page.getByRole('button', { name: 'Abrir borrador.docx' }).click();
    await expect(viewer(page).getByText(/está en preparación/)).toBeVisible();
    await shotDetail(page, 'viewer-refused');
  });
});

test('computer: the links are the same as before', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openDetail(page, 'request', { files: FILES, fileAnswer });
  await expect(page.getByRole('link', { name: 'Ver en línea Acta.pdf' })).toHaveAttribute('target', '_blank');
  await expect(page.getByRole('link', { name: 'Ver en línea Cotizacion.xlsx' })).toHaveAttribute('href', 'https://example.com/2');
  await expect(page.getByRole('link', { name: 'Abrir / descargar' }).first()).toHaveAttribute('href', /download=1/);
  await expect(page.getByRole('button', { name: /^Abrir .*\.(docx|xlsx|pdf)$/ })).toHaveCount(0);
});
