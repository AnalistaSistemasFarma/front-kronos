import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { openDetail, REQUEST_ID, shotDetail, TASK_ID, type DetailOptions } from './detail-mock';

/** Detail of a request and of a task on phones (2026-12-28): what it is, where it is, what the person has to do. */
const screen = (page: Page) => page.getByTestId('request-detail-phone');
const position = (page: Page) => page.getByTestId('detail-position');
const primary = (page: Page) => page.getByTestId('detail-primary');
const sideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/** Elements of the page wider than the screen, except the ones inside a box that scrolls by itself. */
const tooWide = (page: Page) =>
  screen(page).evaluate((root) =>
    [...root.querySelectorAll('*')]
      .filter((e) => {
        const box = e.getBoundingClientRect();
        if (box.width === 0 || box.right <= innerWidth + 1) return false;
        for (let p = e.parentElement; p && p !== root; p = p.parentElement) if (/auto|scroll|hidden/.test(getComputedStyle(p).overflowX)) return false;
        return true;
      })
      .map((e) => `${e.tagName} ${String(e.className).slice(0, 60)} ${e.textContent?.slice(0, 30)}`)
  );

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  for (const dark of [true, false]) {
    test(`requester: who has it and since when (${dark ? 'dark' : 'light'})`, async ({ page }) => {
      await openDetail(page, 'request', { dark, nav: true });
      await expect(screen(page).getByRole('heading', { level: 1 })).toHaveText('Contrato con el proveedor de aseo');
      await expect(position(page)).toContainText('Revisión jurídica');
      await expect(position(page)).toContainText('Óscar Mena, desde el 22 dic');
      await expect(screen(page)).toContainText('2 de 3');
      await expect(screen(page)).toContainText('Mañana le confirmo.');
      await expect(primary(page)).toHaveCount(0);
      expect(await sideScroll(page)).toBeLessThanOrEqual(0);
      const avatar = (await screen(page).locator('.mantine-Avatar-root').first().boundingBox())!;
      expect(avatar.width).toBe(avatar.height);
      await shotDetail(page, `detail-requester-${dark ? 'dark' : 'light'}`);
      await shotDetail(page, `detail-requester-${dark ? 'dark' : 'light'}-full`, true);
      await page.getByTestId('detail-options').click();
      await expect(page.getByRole('menuitem', { name: 'Resolver solicitud' })).toHaveCount(0);
      await expect(page.getByRole('menuitem', { name: 'Tareas y responsables' })).toHaveCount(0);
      await page.getByRole('menuitem', { name: 'Pasos e historial' }).click();
      await expect(page.getByRole('dialog', { name: 'Pasos e historial' })).toContainText('Radicación');
      await shotDetail(page, `detail-steps-${dark ? 'dark' : 'light'}`);
    });
  }

  test('person with the task: opens the task, at its own address', async ({ page }) => {
    await openDetail(page, 'request', { role: 'assignee', dark: true });
    await expect(position(page)).toContainText('Le toca: Revisión jurídica');
    await expect(position(page)).toContainText('Pide Lina Prado');
    await expect(primary(page)).toBeInViewport();
    await primary(page).click();
    await expect(page).toHaveURL(new RegExp(`/view-activities\\?id=${TASK_ID}`));
    await expect(primary(page)).toHaveText('Resolver tarea');
    await shotDetail(page, 'detail-task-dark');
  });

  test('payment to authorize: the amount and the date on the first screen', async ({ page }) => {
    await openDetail(page, 'request', { role: 'assignee', taskStatus: 4, authorization: true, kind: 'payment', dark: true });
    await expect(position(page)).toContainText('Le toca autorizar');
    await expect(position(page)).toContainText('Desde el 22 dic');
    await expect(page.getByTestId('request-facts').getByText('$ 48.250.000')).toBeInViewport();
    await expect(page.getByText('Fecha estimada de pago')).toBeInViewport();
  });

  test('a signature opens the item in Autorizaciones', async ({ page }) => {
    const { calls } = await openDetail(page, 'request', { role: 'assignee', taskStatus: 4, authorization: true, authorizationKind: 'signature' });
    await expect(primary(page)).toHaveText('Ir a autorizar');
    await primary(page).click();
    await expect(page).toHaveURL(/\/process\/authorization/);
    await expect(page.getByLabel('ID Solicitud')).toHaveValue(String(REQUEST_ID));
    expect(calls).toEqual([]);
  });

  test('returned: the reason first, and reopening', async ({ page }) => {
    await openDetail(page, 'request', { status: 7, dark: true });
    await expect(position(page)).toContainText('Devuelta: corrija y reabra');
    await expect(page.getByTestId('detail-reason')).toContainText('Falta el RUT actualizado del proveedor.');
    await expect(primary(page)).toHaveText('Reabrir solicitud');
    await shotDetail(page, 'detail-returned-dark');
  });

  test('closed: the result first and nothing to do', async ({ page }) => {
    await openDetail(page, 'request', { status: 2, role: 'owner', dark: true });
    await expect(position(page)).toContainText('Resuelta');
    await expect(position(page)).toContainText('Óscar Mena, 26 dic');
    await expect(page.getByTestId('detail-reason')).toContainText('Contrato firmado por las dos partes.');
    await expect(primary(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Adjuntar archivos' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Editar / })).toHaveCount(0);
    await page.getByTestId('detail-options').click();
    await expect(page.getByRole('menuitem', { name: 'Devolver' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await shotDetail(page, 'detail-closed-dark');
  });

  test('AI steps: what they did, and the complete history', async ({ page }) => {
    await openDetail(page, 'request', { kind: 'ai', role: 'assignee', dark: true });
    await expect(page.getByTestId('agent-steps')).toContainText('Encontró 2 datos por confirmar');
    await shotDetail(page, 'detail-ai-dark');
    await page.getByTestId('agent-steps').getByRole('button', { name: 'Historial completo' }).click();
    await expect(page.getByRole('dialog', { name: 'Pasos e historial' })).toContainText('Revisión preliminar');
  });

  test('owner: the options open the dialogs of the page', async ({ page }) => {
    await openDetail(page, 'request', { role: 'owner', dark: true });
    await page.getByTestId('detail-options').click();
    for (const name of ['Tareas y responsables', 'Descargar todos los archivos', 'Resolver solicitud', 'Devolver', 'Cancelar solicitud']) await expect(page.getByRole('menuitem', { name })).toBeVisible();
    await shotDetail(page, 'detail-options-dark');
    await page.getByRole('menuitem', { name: 'Devolver' }).click();
    const form = page.getByRole('dialog', { name: 'Devolver solicitud' });
    await form.getByRole('button', { name: 'Guardar Cambios' }).click();
    await expect(form.getByText('La descripción de la resolución es requerida cuando se cambia el estado').first()).toBeVisible();
    await shotDetail(page, 'detail-return-form-dark');
    await form.getByRole('button', { name: 'Cancelar' }).click();
    await expect(form).toHaveCount(0);
  });

  test('viewer: reads, without actions of others', async ({ page }) => {
    await openDetail(page, 'request', { role: 'viewer' });
    await expect(primary(page)).toHaveCount(0);
    await page.getByTestId('detail-options').click();
    await expect(page.getByRole('menuitem', { name: 'Descargar todos los archivos' })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: 'Resolver solicitud' })).toHaveCount(0);
  });

  test('previous and next change the request', async ({ page }) => {
    await openDetail(page, 'request', { nav: true });
    await screen(page).getByRole('button', { name: 'Siguiente' }).click();
    await expect(page).toHaveURL(/view-request\?id=4830/);
  });

  test('a task that needs another request offers to create it', async ({ page }) => {
    await openDetail(page, 'task', { role: 'assignee', linked: true, dark: true });
    await expect(primary(page)).toHaveText('Crear solicitud del flujo');
    await shotDetail(page, 'detail-linked-dark');
    await primary(page).click();
    await expect(page).toHaveURL(/create-request\?linkedProcess=77&originTask=903&company=3/);
  });

  test('a link to sign a document still reaches it', async ({ page }) => {
    await openDetail(page, 'request', { extraQuery: '&orionAction=view&orionFileId=f-2' });
    await expect(page.getByTestId('detail-files')).toContainText('Contrato firmado.pdf');
  });
});

const LONG = 'Estandarización-interempresarial-de-procedimientos-electroencefalográficos y validación documental de los equipos';
for (const width of [320, 390]) {
  for (const kind of ['plain', 'purchase', 'sales', 'prices'] as const) {
    test(`${width} px does not overflow: ${kind}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await openDetail(page, 'request', { kind, role: 'owner', subject: LONG, dark: true, palette: 'custom:#b4532a:#5c7a29', nav: true });
      await expect(position(page)).toBeVisible();
      if (kind !== 'plain') await expect(screen(page).getByText(/Solicitud de compra en SAP|Oferta de venta|Actualización de precios · /).first()).toBeVisible();
      await page.waitForTimeout(500);
      expect(await sideScroll(page)).toBeLessThanOrEqual(0);
      expect(await tooWide(page)).toEqual([]);
      await shotDetail(page, `detail-${width}-${kind}`, true);
    });
  }
}

test('320 px with large text does not overflow', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openDetail(page, 'request', { role: 'assignee', subject: LONG, dark: true, nav: true });
  await expect(primary(page)).toBeVisible();
  await page.addStyleTag({ content: 'html { font-size: 24px !important; }' });
  await page.waitForTimeout(300);
  expect(await tooWide(page)).toEqual([]);
  await shotDetail(page, 'detail-320-large-text');
});

for (const [target, options] of [['request', { role: 'owner' }], ['task', { role: 'assignee' }]] as [('request' | 'task'), DetailOptions][]) {
  test(`computer: the page of the ${target} is the same`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { reads } = await openDetail(page, target, options);
    await expect(page.getByText(target === 'task' ? `Tarea #${TASK_ID} - Solicitud #${REQUEST_ID}` : `Solicitud #${REQUEST_ID}`).first()).toBeVisible();
    await expect(screen(page)).toHaveCount(0);
    await page.waitForTimeout(1500);
    // The question of the phone about authorizations is not asked here.
    expect([...reads].filter((path) => path.includes('authorization-activities'))).toEqual([]);
    await shotDetail(page, `detail-computer-${target}`, true);
  });
}
