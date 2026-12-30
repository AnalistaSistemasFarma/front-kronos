import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { layoutProblems } from '../fixtures/phone-layout';
import { openDetail, shotDetail, type DetailOptions } from '../requests/detail-mock';

/**
 * Emoji celebrations (2026-12-30): they appear only after the server confirms an action, never take a click
 * and respect the choice of the person. Everything is simulated: no test touches real data.
 */
const PAYMENT: DetailOptions = { role: 'assignee', taskStatus: 4, authorization: true, kind: 'payment' };
const PREFS = '**/api/profile/ui-preferences';

/** Counts the celebrations of the page: a layer lives less than two seconds. */
async function count(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { bursts: number };
    w.bursts = 0;
    new MutationObserver((changes) => {
      for (const change of changes) for (const node of change.addedNodes) if (node instanceof HTMLElement && 'celebration' in node.dataset) w.bursts++;
    }).observe(document, { childList: true, subtree: true });
  });
}
const bursts = (page: Page) => page.evaluate(() => (window as unknown as { bursts: number }).bursts);
const layer = (page: Page) => page.locator('[data-celebration]');
const still = (page: Page) => page.locator('[data-celebration-still]');

async function never(page: Page) {
  await page.waitForTimeout(700);
  expect(await bursts(page)).toBe(0);
  await expect(still(page)).toHaveCount(0);
}

/** Registered after the mock of the page, so it wins. */
async function preferences(page: Page, value: unknown, status = 200) {
  const saved: { key: string; value: unknown }[] = [];
  await page.route(PREFS, (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { prefs: value ? { 'feedback.celebration': value } : {} } });
    saved.push(r.request().postDataJSON());
    return r.fulfill({ status, json: {} });
  });
  return saved;
}

async function authorize(page: Page) {
  await page.getByRole('button', { name: 'Autorizar', exact: true }).first().click();
  await page.getByRole('dialog', { name: 'Confirmar autorización' }).getByRole('button', { name: 'Autorizar', exact: true }).click();
}
async function close(page: Page, state: 'Resuelto' | 'Cancelado' | 'Devolver') {
  await page.getByRole('button', { name: /^(Editar|Cerrar) Solicitud$/ }).click();
  await page.getByLabel('Estado de la solicitud').first().click();
  await page.getByRole('option', { name: state }).click();
  await page.getByLabel('Descripción de la resolución').fill('Contrato firmado.');
  await page.getByRole('button', { name: 'Guardar Cambios' }).click();
}

async function resolveTask(page: Page) {
  await page.getByRole('button', { name: /^(Editar|Cerrar) (Actividad|Tarea)$/ }).first().click();
  await page.getByLabel('Estado de la').first().click();
  await page.getByRole('option', { name: 'Resuelto' }).click();
  await page.getByLabel(/Descripción de la resolución/).fill('Revisado.');
  await page.getByRole('button', { name: 'Guardar Cambios' }).last().click();
}

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
// A service worker would answer before the simulated API in WebKit.
test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page, context, baseURL }) => {
  await sesion(context, baseURL!);
  await count(page);
});

test.describe('computer', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('an authorization throws a few emojis, lets the clicks through and cleans up', async ({ page }) => {
    await openDetail(page, 'board', PAYMENT);
    await expect(page.getByText('#4821').first()).toBeVisible();
    await authorize(page);
    await expect(layer(page)).toBeAttached();
    await expect(page.getByText('Solicitud autorizada').first()).toBeVisible();
    const seen = await layer(page).evaluate((el) => ({
      pieces: el.childElementCount,
      hidden: el.getAttribute('aria-hidden'),
      above: el.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2)),
    }));
    expect(seen).toEqual({ pieces: 8, hidden: 'true', above: false });
    await shotDetail(page, 'celebration-board');
    await expect(layer(page)).toHaveCount(0);
    expect(await bursts(page)).toBe(1);
  });

  test('nothing appears before the answer, nor when the server refuses', async ({ page }) => {
    await openDetail(page, 'board', { ...PAYMENT, decisionFails: 'refused' });
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route('**/update-activities', async (r) => {
      await held;
      return r.fallback();
    });
    await authorize(page);
    await never(page);
    answer();
    await expect(page.getByText('Esta autorización ya fue decidida por otra persona.').first()).toBeVisible();
    await never(page);
  });

  test('a group is celebrated once, and not when one of them fails', async ({ page }) => {
    for (const fails of [false, true]) {
      await openDetail(page, 'board', { ...PAYMENT, group: true });
      await page.route('**/update-activities', (r) =>
        fails && r.request().postDataJSON().id === 904 ? r.fulfill({ status: 409, json: { error: 'Ya fue decidida.' } }) : r.fallback()
      );
      await page.getByRole('row').getByLabel('Seleccionar todo').check();
      await page.getByRole('region', { name: 'Acciones masivas' }).getByRole('button', { name: /^Autorizar/ }).click();
      await page.getByRole('dialog', { name: 'Confirmar autorización' }).getByRole('button', { name: /^Autorizar/ }).click();
      if (fails) {
        await expect(page.getByText('Se autorizaron 1 y 1 no pudieron procesarse.')).toBeVisible();
        await never(page);
      } else {
        await expect(page.getByText('Solicitudes autorizadas')).toBeVisible();
        await expect.poll(() => bursts(page)).toBe(1);
      }
    }
  });

  test('an invoice is celebrated; one that the server refuses is not', async ({ page }) => {
    const invoice = { companyId: 3, docEntry: 700, company: 'Nativa Pharma', cardName: 'Aseo Total', cardCode: 'P1', invoiceNumber: 'F-9', total: 1000, currency: '$', createdAt: '2026-12-22T08:10:00.000Z', createdBy: 'Lina Prado', assignedTo: null, authorizationType: 'LIDER', state: 'P', decisionTrace: '', own: false, department: 'Compras' };
    for (const refused of [false, true]) {
      await openDetail(page, 'board', {});
      await page.route('**/api/invoices/authorizations', (r) => r.fulfill({ json: { enabled: true, invoices: [invoice], unassigned: [], failedCompanies: [] } }));
      await page.route('**/api/invoices/authorizations/decision', (r) => (refused ? r.fulfill({ status: 409, json: { error: 'Ya fue decidida.' } }) : r.fulfill({ json: { ok: true } })));
      await page.reload();
      await page.getByRole('row').getByLabel('Seleccionar todo').check();
      await page.getByRole('region', { name: 'Acciones masivas' }).getByRole('button', { name: 'Autorizar' }).click();
      await page.getByRole('dialog', { name: 'Confirmar autorización' }).getByRole('button', { name: /^Autorizar/ }).click();
      if (refused) {
        await expect(page.getByText('Ya fue decidida.').first()).toBeVisible();
        await never(page);
      } else await expect.poll(() => bursts(page)).toBe(1);
    }
  });

  test('nothing appears when the choice of the person cannot be read', async ({ page }) => {
    await openDetail(page, 'board', PAYMENT);
    await page.route(PREFS, (r) => r.fulfill({ status: 503, json: { prefs: {} } }));
    await page.reload();
    await authorize(page);
    await expect(page.getByText('Solicitud autorizada').first()).toBeVisible();
    await never(page);
  });

  test('a rejection is not celebrated', async ({ page }) => {
    await openDetail(page, 'board', PAYMENT);
    await page.getByRole('button', { name: 'Rechazar', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: /^Rechazar 1 solicitud/ });
    await dialog.getByLabel('Motivo del rechazo').fill('Falta el soporte.');
    await dialog.getByRole('button', { name: 'Rechazar', exact: true }).click();
    await expect(page.getByText('Solicitud rechazada').first()).toBeVisible();
    await never(page);
  });

  test('a signature is not celebrated', async ({ page }) => {
    await openDetail(page, 'board', { ...PAYMENT, kind: 'plain', authorizationKind: 'signature' });
    await expect(page.getByText('#4821').first()).toBeVisible();
    await page.getByRole('button', { name: 'Autorizar', exact: true }).first().click();
    await page.getByRole('dialog', { name: 'Confirmar autorización' }).getByRole('button', { name: 'Autorizar y firmar' }).click();
    await expect(page.getByText('Autorización confirmada')).toBeVisible();
    expect(await bursts(page)).toBe(0);
    await expect(page).toHaveURL(/orionAction=sign/);
    await never(page);
  });

  test('a resolved request is celebrated; a cancelled or returned one is not', async ({ page }) => {
    await openDetail(page, 'request', { role: 'owner' });
    await close(page, 'Resuelto');
    await expect(page.getByText('¡Solicitud cerrada!')).toBeVisible();
    await expect.poll(() => bursts(page)).toBe(1);
    for (const state of ['Cancelado', 'Devolver'] as const) {
      await openDetail(page, 'request', { role: 'owner' });
      await close(page, state);
      if (state === 'Cancelado') await expect(page.getByText('Solicitud cancelada')).toBeVisible();
      await never(page);
    }
  });

  test('a request, task or authorization of the SGC, or of an unknown process, is not celebrated', async ({ page }) => {
    for (const celebrate of [false, 'unknown'] as const) {
      await openDetail(page, 'request', { role: 'owner', celebrate });
      await close(page, 'Resuelto');
      await expect(page.getByText('¡Solicitud cerrada!')).toBeVisible();
      await never(page);

      await openDetail(page, 'task', { role: 'assignee', celebrate });
      await resolveTask(page);
      await expect(page.getByText('¡Actividad completada!')).toBeVisible();
      await never(page);

      await openDetail(page, 'board', { ...PAYMENT, celebrate });
      await authorize(page);
      await expect(page.getByText('Solicitud autorizada').first()).toBeVisible();
      await never(page);
    }
  });

  test('a resolved task is celebrated', async ({ page }) => {
    await openDetail(page, 'task', { role: 'assignee' });
    await resolveTask(page);
    await expect.poll(() => bursts(page)).toBe(1);
  });

  test('respects the switch of the action and the general one', async ({ page }) => {
    for (const value of [{ on: false }, { actions: { authorization: false } }]) {
      await openDetail(page, 'board', PAYMENT);
      await preferences(page, value);
      await page.reload();
      await authorize(page);
      await expect(page.getByText('Solicitud autorizada').first()).toBeVisible();
      await never(page);
    }
  });

  test.describe('less motion', () => {
    test.use({ contextOptions: { reducedMotion: 'reduce' } });

    test('the emojis stay still inside the notice', async ({ page }) => {
      await openDetail(page, 'board', PAYMENT);
      await authorize(page);
      await expect(still(page)).toHaveText('✅😄🤩👌');
      await shotDetail(page, 'celebration-still');
      expect(await bursts(page)).toBe(0);

      await openDetail(page, 'request', { role: 'owner' });
      await close(page, 'Resuelto');
      await expect(still(page)).toHaveText('✅😄🤩👌');
      expect(await bursts(page)).toBe(0);
    });
  });
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('an authorization in the detail is celebrated without a wider page', async ({ page }) => {
    await openDetail(page, 'request', PAYMENT);
    await page.getByTestId('detail-authorize').click();
    await page.getByRole('dialog', { name: 'Confirmar autorización' }).getByRole('button', { name: 'Autorizar', exact: true }).click();
    await expect(layer(page)).toBeAttached();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await shotDetail(page, 'celebration-detail-phone');
    await expect(layer(page)).toHaveCount(0);
    expect(await bursts(page)).toBe(1);
  });

  test('an authorization of the SGC in the detail is not celebrated', async ({ page }) => {
    await openDetail(page, 'request', { ...PAYMENT, celebrate: false });
    await page.getByTestId('detail-authorize').click();
    await page.getByRole('dialog', { name: 'Confirmar autorización' }).getByRole('button', { name: 'Autorizar', exact: true }).click();
    await expect(page.getByText('Solicitud autorizada').first()).toBeVisible();
    await never(page);
  });
});

for (const [name, viewport] of [['computer', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test.describe(`settings · ${name}`, () => {
    test.use({ viewport, hasTouch: name === 'phone' });

    test('changes the emojis, the amount and the actions, and tries them', async ({ page }) => {
      await openDetail(page, 'board', {});
      const saved = await preferences(page, null);
      const last = () => saved.at(-1)?.value;
      await page.goto('/profile?seccion=celebraciones');
      await expect(page.getByLabel('Lanzar emojis al terminar')).toBeChecked();
      await shotDetail(page, `celebration-settings-${name}`);

      await page.getByRole('button', { name: 'Cambiar ✅' }).click();
      await page.getByLabel('Buscar emoji').fill('corazon');
      await shotDetail(page, `celebration-picker-${name}`);
      if (name === 'phone') expect(await layoutProblems(page, ['main'])).toEqual([]);
      await page.getByRole('button', { name: 'corazón azul' }).click();
      await expect(page.getByRole('button', { name: 'Cambiar 💙' })).toBeFocused();
      await expect.poll(last).toMatchObject({ emojis: ['💙', '😄', '🤩', '👌'] });

      await page.getByRole('button', { name: 'Agregar emoji' }).click();
      await page.getByLabel('Buscar emoji').fill('👩🏽‍💻');
      await page.getByRole('button', { name: 'Emoji escrito' }).click();
      await expect(page.getByRole('button', { name: 'Agregar emoji' })).toHaveCount(0);
      await page.getByRole('button', { name: 'Cambiar 😄' }).click();
      await page.getByRole('button', { name: 'Quitar este emoji' }).click();
      await expect.poll(last).toMatchObject({ emojis: ['💙', '🤩', '👌', '👩🏽‍💻'] });

      await page.getByText('Normal', { exact: true }).click();
      await page.getByText('Al cerrar una tarea').click();
      await expect.poll(last).toMatchObject({ level: 'normal', actions: { task: false, ticket: true } });
      await page.getByRole('button', { name: 'Probar' }).click();
      await expect(layer(page).locator('span')).toHaveCount(20);
      await shotDetail(page, `celebration-try-${name}`);

      await page.getByRole('button', { name: 'Volver a los originales' }).click();
      await expect.poll(last).toMatchObject({ on: true, level: 'low', emojis: ['✅', '😄', '🤩', '👌'] });
      await page.getByText('Lanzar emojis al terminar').click();
      await expect(page.getByRole('button', { name: 'Probar' })).toHaveCount(0);
    });
  });
}

test('the last choice is the one saved, also when the first save is slow', async ({ page }) => {
  await openDetail(page, 'board', {});
  const levels: string[] = [];
  await page.route(PREFS, async (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { prefs: {} } });
    const { level } = r.request().postDataJSON().value;
    if (level === 'high') await page.waitForTimeout(800);
    levels.push(level);
    return r.fulfill({ json: { ok: true } });
  });
  await page.goto('/profile?seccion=celebraciones');
  await page.getByText('Muchos', { exact: true }).click();
  await page.getByText('Normal', { exact: true }).click();
  await expect.poll(() => levels).toEqual(['high', 'normal']);
});

test('says when the choice was not saved', async ({ page }) => {
  await openDetail(page, 'board', {});
  await preferences(page, null, 503);
  await page.goto('/profile?seccion=celebraciones');
  await page.getByText('Muchos', { exact: true }).click();
  await expect(page.getByText('No se pudo guardar. El cambio vale solo hasta que recargue la página.')).toBeVisible();
});
