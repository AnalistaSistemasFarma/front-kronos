import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, USUARIO, sesion } from '../chat/chat-simulado';
import { BLOCK_MESSAGE, openForm } from './form-mock';
import { noSideScroll, request, shot } from './requests-mock';

/** Form that creates a request on phones (2026-12-26). Every POST is simulated: no test creates a request. */
const form = (page: Page) => page.getByTestId('request-form-phone');
const submit = (page: Page) => form(page).getByRole('button', { name: /Crear solicitud|Creando/ });
const pick = async (page: Page, search: string, name: string) => {
  await form(page).getByRole('searchbox').fill(search);
  await form(page).getByTestId('process-option').filter({ hasText: name }).first().click();
};
const write = async (page: Page, subject = 'Concepto', description = 'Necesito un concepto jurídico.') => {
  await form(page).getByLabel('Asunto').fill(subject);
  await form(page).getByLabel('Descripción').fill(description);
};
const drafts = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('kronos:request-draft:')));
const pdf = { name: 'cotizacion.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') };

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  for (const dark of [true, false]) {
    test(`search, fill, errors and confirmation (${dark ? 'dark' : 'light'})`, async ({ page }) => {
      const mode = dark ? 'dark' : 'light';
      const { sent } = await openForm(page, { dark, requests: [{ ...request(4821, 'Contrato de aseo'), id_category: 11 }], sla: { sla_value: 3, sla_unit: 'business_days' } });
      await page.getByTestId('requests-new').click();
      await expect(form(page).getByText('Las que más usa')).toBeVisible();
      await shot(page, `form-start-${mode}`);
      await form(page).getByRole('searchbox').fill('póliza');
      await expect(form(page).getByText('Bloqueado temporalmente')).toBeVisible();
      await form(page).getByRole('searchbox').fill('contrato');
      await expect(form(page).getByTestId('process-option')).toHaveCount(2);
      await shot(page, `form-search-${mode}`);
      await form(page).getByTestId('process-option').filter({ hasText: 'Contrato con proveedor' }).click();
      await write(page, 'Contrato de aseo', 'Renovar el contrato de aseo.');
      await submit(page).click();
      await expect(form(page).getByTestId('form-problems')).toContainText('Revise 3 datos');
      expect(sent.creations).toHaveLength(0);
      await expect(form(page).getByLabel('Tipo de contrato').first()).toBeInViewport();
      await shot(page, `form-errors-${mode}`);

      await form(page).getByLabel('Tipo de contrato').first().click();
      await page.getByRole('option', { name: 'Renovación' }).click();
      await form(page).getByLabel('Contrato anterior').fill('C-14');
      await form(page).getByLabel('Fecha de inicio').fill('2027-02-01');
      await form(page).getByRole('group', { name: '¿Tiene anticipo?' }).getByRole('button', { name: 'No' }).click();
      await form(page).locator('[data-title="Cotización firmada"] input[type=file]').setInputFiles(pdf);
      await expect(form(page).getByText('Si cierra, el texto queda en este celular; los archivos no.')).toBeVisible();
      await noSideScroll(page);
      await shot(page, `form-filled-${mode}`);
      await submit(page).click();
      const done = page.getByTestId('request-created');
      await expect(done).toContainText('Solicitud 4821 creada');
      await expect(done).toContainText('La atiendeLina Prado');
      await expect(done).toContainText('Primer pasoRevisión jurídica (2 de 3)');
      await expect(done).toContainText('Tiempo de atención3 días hábiles');
      await shot(page, `form-created-${mode}`);
      expect(await drafts(page)).toEqual([]);
      await done.getByRole('button', { name: 'Ver solicitud' }).click();
      await expect(page).toHaveURL(/view-request\?id=4821&from=create-request/);
    });
  }

  test('facts the app does not know have no line', async ({ page }) => {
    await openForm(page);
    await page.getByTestId('requests-new').click();
    await pick(page, 'concepto', 'Concepto jurídico');
    await write(page);
    await submit(page).click();
    const done = page.getByTestId('request-created');
    await expect(done).toContainText('Primer paso');
    await expect(done).not.toContainText('La atiende');
    await expect(done).not.toContainText('Tiempo de atención');
    await done.getByRole('button', { name: 'Volver a Solicitudes' }).click();
    await page.getByTestId('requests-new').click();
    await expect(form(page).getByText('¿Qué necesita?')).toBeVisible();
    await expect(form(page).getByTestId('draft-restored')).toHaveCount(0);
  });

  test('the draft comes back without files, and can be discarded', async ({ page }) => {
    await openForm(page);
    await page.getByTestId('requests-new').click();
    await pick(page, 'proveedor', 'Contrato con proveedor');
    await write(page, 'Contrato de aseo');
    await form(page).getByLabel('Tipo de contrato').first().click();
    await page.getByRole('option', { name: 'Renovación' }).click();
    await form(page).getByLabel('Contrato anterior').fill('C-14');
    await form(page).locator('[data-title="Cotización firmada"] input[type=file]').setInputFiles(pdf);
    // Looking at other processes and coming back keeps everything, files included.
    await form(page).getByRole('button', { name: 'Cambiar proceso' }).click();
    await form(page).getByRole('button', { name: 'Volver' }).click();
    await expect(form(page).getByText('cotizacion.pdf')).toBeVisible();
    expect(await drafts(page)).toEqual([`kronos:request-draft:${USUARIO.id}:3`]);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('cotizacion.pdf');
    await page.reload();
    await page.addStyleTag({ content: 'nextjs-portal { display: none; }' });
    await page.getByTestId('requests-new').click();
    await expect(form(page).getByTestId('draft-restored')).toBeVisible();
    await expect(form(page).getByLabel('Asunto')).toHaveValue('Contrato de aseo');
    await expect(form(page).getByLabel('Contrato anterior')).toHaveValue('C-14');
    await expect(form(page).getByText('cotizacion.pdf')).toHaveCount(0);
    await shot(page, 'form-draft-light');
    await form(page).getByRole('button', { name: 'Descartar' }).click();
    await expect(form(page).getByText('¿Qué necesita?')).toBeVisible();
    expect(await drafts(page)).toEqual([]);
  });

  test('each company has its own draft', async ({ page }) => {
    await openForm(page);
    await page.getByTestId('requests-new').click();
    await pick(page, 'concepto', 'Concepto jurídico');
    await write(page, 'De la primera');
    const changeCompany = async (name: string) => {
      await form(page).getByRole('button', { name: 'Cambiar empresa' }).click();
      await form(page).getByLabel('Empresa').first().click();
      await page.getByRole('option', { name }).click();
    };
    await form(page).getByRole('button', { name: 'Cambiar proceso' }).click();
    await changeCompany('Andina Salud');
    // Without a draft there, the text goes with the person.
    await expect.poll(() => drafts(page)).toEqual([`kronos:request-draft:${USUARIO.id}:4`]);
    await pick(page, 'sistema', 'Acceso a un sistema');
    await expect(form(page).getByLabel('Asunto')).toHaveValue('De la primera');
    await expect(form(page).getByRole('heading', { name: 'Acceso a un sistema' })).toBeVisible();
  });

  test('blocked before, and blocked while filling', async ({ page }) => {
    const { sent } = await openForm(page);
    await page.getByTestId('requests-new').click();
    await pick(page, 'póliza', 'Póliza');
    await expect(form(page).getByTestId('process-blocked-panel')).toContainText(BLOCK_MESSAGE);
    await expect(submit(page)).toHaveCount(0);
    await form(page).getByRole('button', { name: 'Cambiar proceso' }).click();
    await pick(page, 'certificación', 'Certificación');
    await expect(form(page).getByTestId('process-block-notice')).toBeVisible();
    await write(page);
    await submit(page).click();
    await expect(form(page).getByText(BLOCK_MESSAGE)).toBeVisible();
    await expect(form(page).getByLabel('Asunto')).toHaveValue('Concepto');
    expect(sent.creations).toHaveLength(1);
  });

  test('a purchase opens its own form, never the general one', async ({ page }) => {
    await openForm(page);
    await page.getByTestId('requests-new').click();
    await pick(page, 'insumos', 'Compra de insumos');
    await expect(submit(page)).toHaveCount(0);
    await expect(form(page).getByLabel('Asunto')).toHaveCount(0);
    await shot(page, 'form-purchase-light');
  });

  test('two quick taps send one request', async ({ page }) => {
    const { sent } = await openForm(page, { createDelay: 800 });
    await page.getByTestId('requests-new').click();
    await pick(page, 'concepto', 'Concepto jurídico');
    await write(page);
    await expect(submit(page)).toBeEnabled();
    await submit(page).evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
    await expect(page.getByTestId('request-created')).toBeVisible();
    expect(sent.creations).toHaveLength(1);
  });

  test('nothing is sent before the fields of the process load, and a failure can be retried', async ({ page }) => {
    const { state } = await openForm(page, { fieldsDelay: 1500, fieldsFail: true });
    await page.getByTestId('requests-new').click();
    await pick(page, 'proveedor', 'Contrato con proveedor');
    await expect(submit(page)).toBeDisabled();
    await expect(form(page).getByText('No se pudieron cargar los campos de este proceso.')).toBeVisible();
    await expect(submit(page)).toBeDisabled();
    state.fieldsFail = false;
    await form(page).getByRole('button', { name: 'Reintentar' }).click();
    await expect(form(page).getByLabel('Tipo de contrato').first()).toBeVisible();
    await expect(submit(page)).toBeEnabled();
  });

  test('server error, no answer, and files that do not go up', async ({ page }) => {
    const { state } = await openForm(page, { fail: 'server' });
    await page.getByTestId('requests-new').click();
    await pick(page, 'concepto', 'Concepto jurídico');
    await write(page);
    await form(page).locator('[data-title="Archivo"] input[type=file]').setInputFiles(pdf);
    await submit(page).click();
    await expect(form(page).getByText('No se pudo crear la solicitud. Intente de nuevo.')).toBeInViewport();
    state.fail = 'network';
    await submit(page).click();
    await expect(form(page).getByText('revise en Solicitudes si quedó creada')).toBeInViewport();
    await expect(form(page).getByLabel('Asunto')).toHaveValue('Concepto');
    state.fail = 'upload';
    await submit(page).click();
    await expect(page.getByTestId('request-created')).toContainText('No se pudieron subir todos los archivos.');
  });

  test('from a task: fixed process, and no draft', async ({ page }) => {
    await openForm(page, { query: '?linkedProcess=101&originTask=77&company=4' });
    await expect(form(page).getByRole('heading', { name: 'Concepto jurídico' })).toBeVisible();
    await expect(form(page).getByRole('button', { name: 'Cambiar proceso' })).toHaveCount(0);
    await write(page);
    expect(await drafts(page)).toEqual([]);
    await form(page).getByRole('button', { name: 'Cerrar' }).click();
    await page.getByTestId('requests-new').click();
    await expect(form(page).getByText('¿Qué necesita?')).toBeVisible();
  });
});

for (const width of [320, 390]) {
  test(`${width} px: the button stays over the keyboard`, async ({ page }) => {
    const height = width === 320 ? 568 : 844;
    const visible = height - 290;
    await page.setViewportSize({ width, height });
    // The keyboard of a phone shrinks the visual viewport only; a computer browser has none, so it is simulated.
    await page.addInitScript(() => {
      const viewport = Object.assign(new EventTarget(), { width: innerWidth, height: innerHeight, offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1 });
      Object.defineProperty(window, 'visualViewport', { value: viewport });
    });
    await openForm(page, { dark: true, palette: 'custom:#b4532a:#5c7a29' });
    await page.getByTestId('requests-new').click();
    await pick(page, 'proveedor', 'Contrato con proveedor');
    await write(page, 'Contrato de aseo', 'Renovar el contrato de aseo.');
    await expect(form(page).getByLabel('Plazo en meses')).toBeVisible();
    await form(page).getByLabel('Plazo en meses').focus();
    await page.evaluate((h) => {
      Object.assign(window.visualViewport!, { height: h });
      window.visualViewport!.dispatchEvent(new Event('resize'));
    }, visible);
    await page.waitForTimeout(200);
    const button = (await submit(page).boundingBox())!;
    const field = (await form(page).getByLabel('Plazo en meses').boundingBox())!;
    expect(button.y + button.height).toBeLessThanOrEqual(visible);
    // The field being written is whole, between the title and the button.
    expect(field.y).toBeGreaterThanOrEqual(56);
    expect(field.y + field.height).toBeLessThanOrEqual(button.y);
    await noSideScroll(page);
    await shot(page, `form-keyboard-${width}`);
  });
}

test('320 px with large text does not overflow', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openForm(page, { dark: true });
  await page.addStyleTag({ content: 'html { font-size: 24px !important; }' });
  await page.getByTestId('requests-new').click();
  const inside = () => form(page).evaluate((root) => [root, ...root.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(e).position !== 'absolute').map((e) => e.className));
  expect(await inside()).toEqual([]);
  await shot(page, 'form-320-start-large-text');
  await pick(page, 'dotación', 'Dotación');
  await form(page).getByRole('button', { name: 'Agregar fila' }).click();
  expect(await inside()).toEqual([]);
  await shot(page, 'form-320-table-large-text');
});

test.describe('computer', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('a tap outside keeps the text', async ({ page }) => {
    await openForm(page);
    await page.getByRole('button', { name: 'Crear Nueva Solicitud' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await page.mouse.click(8, 450);
    // Without text it closes as before.
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: 'Crear Nueva Solicitud' }).click();
    await pick(page, 'concepto', 'Concepto jurídico');
    await dialog.getByLabel('Asunto').fill('No se pierde');
    await page.mouse.click(8, 450);
    await expect(dialog.getByLabel('Asunto')).toHaveValue('No se pierde');
  });

  test('two clicks after creating do not create another one', async ({ page }) => {
    const { sent } = await openForm(page, { query: '?linkedProcess=101&originTask=77&company=4' });
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Asunto').fill('Concepto');
    await dialog.getByLabel('Descripción').fill('Viene de una tarea.');
    const button = dialog.getByRole('button', { name: 'Crear Solicitud' });
    await button.dblclick();
    await expect(page).toHaveURL(/view-request\?id=4821/);
    expect(sent.creations).toHaveLength(1);
  });

  test('a creation error is in front', async ({ page }) => {
    await openForm(page, { fail: 'server', query: '?linkedProcess=101&originTask=77&company=4' });
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Asunto').fill('Concepto');
    await dialog.getByLabel('Descripción').fill('Viene de una tarea.');
    await dialog.getByRole('button', { name: 'Crear Solicitud' }).click();
    await expect(dialog.getByRole('alert').filter({ hasText: 'No se pudo crear la solicitud' })).toBeInViewport();
    await expect(dialog.getByLabel('Asunto')).toHaveValue('Concepto');
  });
});
