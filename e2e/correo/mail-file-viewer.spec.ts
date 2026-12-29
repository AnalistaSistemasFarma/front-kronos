import { expect, test, type Page } from '@playwright/test';
import { CAPTURAS, REMOTO, SECRET, sesion, USUARIO } from '../chat/chat-simulado';
import { samplePdf } from '../fixtures/sample-pdf';

/** Images and PDFs of a message in the phone viewer (2026-12-28). The mailbox is simulated. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const FILES = [
  { id: 'ADJ-1AAAA', nombre: 'Contrato de arrendamiento.pdf', tipo: 'application/pdf', tamano: 20_480, enLinea: false }, // english-check-ignore: mail API field
  { id: 'ADJ-2AAAA', nombre: 'Escaneo.pdf', tipo: 'application/octet-stream', tamano: 30_720, enLinea: false }, // english-check-ignore: mail API field
  { id: 'ADJ-3AAAA', nombre: 'Fachada.png', tipo: 'image/png', tamano: 9_216, enLinea: false }, // english-check-ignore: mail API field
  { id: 'ADJ-4AAAA', nombre: 'Precios.xlsx', tipo: 'application/vnd.ms-excel', tamano: 9_216, enLinea: false }, // english-check-ignore: mail API field
];
const sender = { nombre: 'Usuario Uno', correo: 'uno@example.com' };
const THREAD = {
  conversationId: 'CONV-01AAAA',
  asunto: 'Contrato de arrendamiento',
  vinculo: null, // english-check-ignore: mail API field
  pendientes: 0,
  mensajes: [{ id: 'MSG-0001AAAA', internetMessageId: '<1@x>', asunto: 'Contrato de arrendamiento', de: sender, para: [], cc: [], fecha: '2026-12-15T14:00:00Z', leido: true, enCaso: false, remotasBloqueadas: 0, html: '<p>Van los archivos.</p>', adjuntos: FILES }], // english-check-ignore: mail API field
};

async function openThread(page: Page, dark = false, failing = false) {
  const reads: URLSearchParams[] = [];
  const theme = { colorScheme: dark ? 'dark' : 'light', themePalette: 'gss' };
  await page.addInitScript((scheme) => localStorage.setItem('theme', scheme), theme.colorScheme);
  await page.route('**/api/**', (r) => {
    const url = new URL(r.request().url());
    const json = (value: unknown, status = 200) => r.fulfill({ status, json: value });
    switch (url.pathname) {
      case '/api/auth/session':
        return json({ user: { ...USUARIO, ...theme }, expires: '2099-01-01T00:00:00Z' });
      case '/api/correo':
        return json({ usuario: { id: USUARIO.id, nombre: USUARIO.name, email: USUARIO.email }, empresas: [], conexion: { modo: 'graph', disponible: true, correo: USUARIO.email, envioHabilitado: false, etiquetarHabilitado: false, sincronizacionAutomatica: false } }); // english-check-ignore: mail API field
      case '/api/correo/carpetas':
        return json({ carpetas: [{ id: 'FOLDER-INBOXAAAA', nombre: 'Bandeja de entrada', total: 1, noLeidos: 0 }] });
      case '/api/correo/mensajes':
        return json({ mensajes: [], siguiente: null }); // english-check-ignore: mail API field
      case '/api/correo/hilo':
        return json({ hilo: THREAD }); // english-check-ignore: mail API field
      case '/api/correo/adjunto':
        reads.push(url.searchParams);
        if (failing) return json({ error: 'No se encontró el adjunto en su buzón.' }, 404);
        return url.searchParams.get('adjunto') === 'ADJ-3AAAA' ? r.fulfill({ contentType: 'image/png', body: PNG }) : r.fulfill({ contentType: 'application/pdf', body: samplePdf(3) });
      default:
        return json({});
    }
  });
  await page.goto('/process/correo?hilo=CONV-01AAAA');
  await expect(page.getByTestId('correo-adjunto').first()).toBeVisible();
  return reads;
}
const shot = async (page: Page, name: string) => {
  if (!CAPTURAS) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${CAPTURAS}/${name}.png` });
};
const viewer = (page: Page) => page.getByRole('dialog').filter({ has: page.getByTestId('chat-visor-barra') });

test.skip(!SECRET || REMOTO, 'needs a local session');
test.beforeEach(async ({ context, baseURL }) => {
  await sesion(context, baseURL!);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  for (const dark of [false, true]) {
    test(`PDF and image open in the viewer (${dark ? 'dark' : 'light'})`, async ({ page }) => {
      const reads = await openThread(page, dark);
      const mode = dark ? 'dark' : 'light';
      const eye = page.getByRole('button', { name: 'Ver en línea Contrato de arrendamiento.pdf' });
      await eye.scrollIntoViewIfNeeded();
      await shot(page, `mail-files-${mode}`);
      expect(reads).toHaveLength(0);
      await eye.click();
      await expect(viewer(page).getByTestId('chat-visor-pagina-actual')).toContainText('de 3');
      // The view goes through the route that records each read.
      expect(reads[0].toString()).toBe('mensaje=MSG-0001AAAA&adjunto=ADJ-1AAAA&ver=1');
      await expect(viewer(page).getByText('Compartir')).toHaveCount(0);
      await expect(viewer(page).getByTestId('chat-visor-descargar')).toHaveAttribute('href', '/api/correo/adjunto?mensaje=MSG-0001AAAA&adjunto=ADJ-1AAAA');
      await shot(page, `mail-pdf-${mode}`);
      await viewer(page).getByRole('button', { name: 'Volver' }).click();
      await expect(viewer(page)).toHaveCount(0);

      await page.getByRole('button', { name: 'Ver en línea Escaneo.pdf' }).click();
      await expect(viewer(page).getByTestId('chat-visor-pagina-actual')).toContainText('de 3');
      await viewer(page).getByRole('button', { name: 'Volver' }).click();

      const before = reads.length;
      await page.getByRole('button', { name: 'Ver en línea Fachada.png' }).click();
      await expect(viewer(page).getByRole('img', { name: 'Fachada.png' })).toBeVisible();
      expect(reads.length - before).toBe(1);
      await viewer(page).getByRole('button', { name: 'Volver' }).click();
      await expect(page.getByRole('button', { name: /Precios/ })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Descargar Precios.xlsx' })).toBeVisible();
      await expect(page.getByTestId('correo-hilo')).toBeVisible();
    });
  }

  test('a refusal shows the reason of the server', async ({ page }) => {
    await openThread(page, false, true);
    await page.getByRole('button', { name: 'Ver en línea Contrato de arrendamiento.pdf' }).click();
    await expect(viewer(page).getByText('No se encontró el adjunto en su buzón.')).toBeVisible();
  });
});

test('computer: PDF in a new tab and image in the window, as before', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openThread(page);
  await expect(page.getByRole('link', { name: 'Ver Contrato de arrendamiento.pdf' })).toHaveAttribute('target', '_blank');
  await page.getByRole('button', { name: 'Ver Fachada.png' }).click();
  await expect(page.getByRole('dialog', { name: 'Fachada.png' }).getByRole('img', { name: 'Fachada.png' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Ver en línea/ })).toHaveCount(0);
});
