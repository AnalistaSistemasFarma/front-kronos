import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { noSideScroll, openRequests, request, shot } from './requests-mock';

/** «Mis solicitudes» on phones (2026-12-26): groups by what the person has to do, options and filter sheet. */
const LIST = [
  request(4818, 'Acceso al tablero de ventas', { company: 1, day: '2026-12-23' }),
  request(4815, 'Certificado de retención 2026', { day: '2026-12-22', consecutive: 'AU-0002' }),
  request(4806, 'Contrato con el proveedor de aseo', { status: 7, day: '2026-12-18' }),
  request(4791, 'Reembolso de gastos de viaje', { status: 7, day: '2026-12-15', company: 1 }),
  request(4774, 'Creación de cliente nuevo', { status: 2, day: '2026-12-10', closed: '2026-12-12' }),
  request(4770, 'Compra de sillas', { status: 3, day: '2025-11-30', closed: '2025-12-02' }),
];
const LONG = 'Estandarización-interempresarial-de-procedimientos-electroencefalográficos y validación documental de los equipos';
const MANY = [
  request(5100, LONG, { status: 7 }),
  ...Array.from({ length: 14 }, (_, i) => request(5000 - i, `Solicitud abierta ${i + 1}`, { company: i % 2, user: 'Nombre Compuesto De Persona Muy Largo' })),
  ...Array.from({ length: 38 }, (_, i) => request(4500 - i, `Solicitud cerrada ${i + 1}`, { status: 2, closed: '2026-12-01' })),
];
const rows = (page: Page) => page.getByTestId('request-row');

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  for (const dark of [true, false]) {
    test(`groups, options, filters and summary (${dark ? 'dark' : 'light'})`, async ({ page }) => {
      const mode = dark ? 'dark' : 'light';
      await openRequests(page, { requests: LIST, dark });
      await expect(page.getByTestId('requests-attention')).toContainText('Contrato con el proveedor de aseo');
      await expect(page.getByTestId('requests-attention')).toContainText('Devuelta. Corrija y reabra');
      const open = page.getByTestId('requests-progress').getByTestId('request-row');
      await expect(open).toHaveCount(2);
      await expect(open.nth(0)).toContainText('Revisión jurídica · Óscar Mena');
      await expect(open.nth(0).getByRole('img', { name: '1 de 3 pasos listos' })).toBeVisible();
      // Without a flow: who handles it, no invented steps.
      await expect(open.nth(1)).toContainText('Lina Prado');
      await expect(open.nth(1)).toContainText('AU-0002 · #4815');
      await expect(page.getByTestId('requests-closed')).toContainText('Resuelta el 12 dic');
      await expect(page.getByTestId('requests-closed')).toContainText('Cancelada el 2 dic 2025');
      expect(await rows(page).evaluateAll((list) => list.map((e) => new URL((e as HTMLAnchorElement).href).searchParams.get('id')))).toEqual(['4806', '4791', '4818', '4815', '4774', '4770']);
      await noSideScroll(page);
      await shot(page, `list-${mode}`);

      await page.getByTestId('requests-options').click();
      for (const name of ['Filtrar', 'Ver resumen', 'Descargar en Excel', 'Compras anteriores']) await expect(page.getByRole('menuitem', { name })).toBeVisible();
      await shot(page, `list-options-${mode}`);
      await page.getByRole('menuitem', { name: 'Filtrar' }).click();
      const sheet = page.getByRole('dialog', { name: 'Filtrar' });
      await sheet.getByRole('button', { name: 'Devueltas' }).click();
      await shot(page, `list-filters-${mode}`);
      await sheet.getByRole('button', { name: 'Ver 2 solicitudes' }).click();
      await expect(rows(page)).toHaveCount(2);
      await expect(page.getByTestId('requests-options')).toHaveAccessibleName('Opciones, 1 filtro activo');
      await page.getByTestId('requests-active-filters').getByRole('button', { name: 'Quitar' }).click();
      await expect(rows(page)).toHaveCount(6);

      await page.getByTestId('requests-options').click();
      await page.getByRole('menuitem', { name: 'Ver resumen' }).click();
      const summary = page.getByRole('dialog', { name: 'Resumen' });
      await expect(summary).toContainText('Tareas resueltas6 de 6');
      expect((await summary.boundingBox())!.height).toBeLessThan(450);
      await shot(page, `list-summary-${mode}`);
      await summary.getByRole('button', { name: /Canceladas/ }).click();
      await expect(rows(page)).toHaveCount(1);
    });
  }

  test('search by text, number and exact number', async ({ page }) => {
    await openRequests(page, { requests: [...LIST, request(94806, 'Otra')] });
    const search = page.getByRole('searchbox');
    await search.fill('4806');
    await expect(rows(page)).toHaveCount(2);
    await search.fill('#4806');
    await expect(rows(page)).toHaveCount(1);
    await search.fill('tableró ventas');
    await expect(rows(page)).toHaveCount(1);
    await search.fill('nada de esto');
    await expect(page.getByText('Ninguna solicitud coincide')).toBeVisible();
    await page.getByRole('button', { name: 'Limpiar búsqueda y filtros' }).click();
    await expect(rows(page)).toHaveCount(7);
  });

  test('many requests: a part first, all on demand, and the choice stays after coming back', async ({ page }) => {
    await openRequests(page, { requests: MANY, dark: true });
    const closed = page.getByTestId('requests-closed');
    await expect(page.getByTestId('requests-progress').getByTestId('request-row')).toHaveCount(10);
    await expect(closed.getByTestId('request-row')).toHaveCount(5);
    await closed.getByRole('button', { name: 'Ver las 38' }).click();
    await expect(closed.getByTestId('request-row')).toHaveCount(38);
    await page.getByTestId('requests-progress').getByRole('button', { name: /En curso/ }).click();
    await page.reload();
    await expect(closed.getByTestId('request-row')).toHaveCount(38);
    await expect(page.getByTestId('requests-progress').getByTestId('request-row')).toHaveCount(0);
    await noSideScroll(page);
  });

  test('opening a request keeps the order of the screen for previous and next', async ({ page }) => {
    await openRequests(page, { requests: LIST });
    await rows(page).nth(2).click();
    await expect(page).toHaveURL(/view-request\?id=4818&from=create-request/);
    const nav = await page.evaluate(() => JSON.parse(sessionStorage.getItem('kronos:request-list-nav')!));
    expect(nav.items.map((i: { id: number }) => i.id)).toEqual([4806, 4791, 4818, 4815, 4774, 4770]);
  });

  test('the Excel has what the screen shows', async ({ page }) => {
    await openRequests(page, { requests: LIST });
    await page.getByTestId('requests-options').click();
    const download = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: 'Descargar en Excel' }).click();
    expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
  });

  test('no requests, and a list that does not load', async ({ page }) => {
    const state = await openRequests(page, { failList: true });
    await expect(page.getByText('No se pudieron cargar las solicitudes.')).toBeVisible();
    await expect(page.getByText('Aún no tiene solicitudes')).toHaveCount(0);
    state.failList = false;
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await expect(page.getByText('Aún no tiene solicitudes')).toBeVisible();
    await expect(page.getByText('No se pudieron cargar las solicitudes.')).toHaveCount(0);
  });
});

test('320 px, custom brand colors and large text do not overflow', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openRequests(page, { requests: MANY, dark: true, palette: 'custom:#b4532a:#5c7a29' });
  await expect(rows(page).first()).toBeVisible();
  await noSideScroll(page);
  await shot(page, 'list-320-brand');
  await page.addStyleTag({ content: 'html { font-size: 24px !important; }' });
  await noSideScroll(page);
  await shot(page, 'list-320-large-text');
});

for (const width of [768, 1440]) {
  test(`${width} px keeps the board`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openRequests(page, { requests: LIST });
    await expect(page.getByRole('heading', { name: 'Solicitudes Generales' })).toBeVisible();
    await expect(page.getByTestId('requests-options')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Crear Nueva Solicitud' })).toBeVisible();
    await expect(page.getByText('Lista de Solicitudes')).toBeVisible();
    await shot(page, `list-wide-${width}`);
  });
}
