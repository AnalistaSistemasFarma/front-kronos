import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { openDetail, REQUEST_ID, TASK_ID, type Call, type DetailOptions } from './detail-mock';

/**
 * Every write of the detail of a request and of a task, compared with a recording made on the pages of
 * 2026-12-28, before the phone screen existed. The computer and the phone must send the same.
 * RECORD_CALLS=1 writes the file again: only for a change that was agreed on.
 */
const RECORDING = path.join(__dirname, 'detail-calls.json');
const recorded: Record<string, Call[]> = existsSync(RECORDING) ? JSON.parse(readFileSync(RECORDING, 'utf8')) : {};

/** How each layout reaches an action. The texts of the dialogs are the same. */
type Hand = {
  note: (page: Page, text: string, mailTo?: string) => Promise<void>;
  close: (page: Page, state: 'Resuelto' | 'Cancelado' | 'Devolver', text: string, mail?: boolean) => Promise<void>;
  reopen: (page: Page, text: string) => Promise<void>;
  editField: (page: Page, label: string, change: (page: Page) => Promise<void>) => Promise<void>;
  tasks: (page: Page) => Promise<void>;
  task: (page: Page, state: string, text?: string) => Promise<void>;
};

const option = (page: Page, name: string | RegExp) => page.getByRole('option', { name }).click();
const computer: Hand = {
  note: async (page, text, mailTo) => {
    await page.getByPlaceholder(/Escribe (un mensaje|una nota)/).fill(text);
    if (mailTo) {
      await page.getByLabel(/Notificar por correo/).first().check();
      await page.getByPlaceholder(/Destinatarios del correo|Buscar y seleccionar/).first().click();
      await option(page, new RegExp(mailTo));
      await page.keyboard.press('Escape');
    }
    await page.getByTestId('send-note').click();
  },
  close: async (page, state, text, mail) => {
    await page.getByRole('button', { name: /^(Editar|Cerrar) Solicitud$/ }).click();
    await page.getByLabel('Estado de la solicitud').first().click();
    await option(page, state);
    if (mail) await page.getByLabel('¿Notificar por correo electrónico a los usuarios?').check();
    await page.getByLabel('Descripción de la resolución').fill(text);
    await page.getByRole('button', { name: 'Guardar Cambios' }).click();
  },
  reopen: async (page, text) => {
    await page.getByRole('button', { name: 'Reabrir solicitud' }).click();
    await page.getByLabel('Motivo de la reapertura').fill(text);
    await page.getByRole('button', { name: 'Reabrir', exact: true }).click();
  },
  editField: async (page, label, change) => {
    const card = page.locator('.mantine-Card-root', { has: page.getByText(label, { exact: true }) }).last();
    await card.getByTitle('Editar campo').click();
    await change(page);
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  },
  tasks: (page) => page.getByRole('button', { name: 'Ver Tareas' }).first().click(),
  task: async (page, state, text) => {
    await page.getByRole('button', { name: 'Editar Tarea' }).first().click();
    await page.getByLabel('Estado de la Tarea').first().click();
    await option(page, state);
    if (text) await page.getByLabel('Descripción de la resolución').fill(text);
    await page.getByRole('button', { name: 'Guardar Cambios' }).first().click();
  },
};

const sheet = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name });
const phone: Hand = {
  note: async (page, text, mailTo) => {
    await page.getByTestId('detail-notes').click();
    const notes = sheet(page, 'Notas');
    await notes.getByPlaceholder(/Escribe (un mensaje|una nota)/).fill(text);
    if (mailTo) {
      await notes.getByLabel(/Notificar por correo/).check();
      await notes.getByPlaceholder(/Destinatarios del correo|Buscar y seleccionar/).click();
      await option(page, new RegExp(mailTo));
      await page.keyboard.press('Tab');
    }
    await notes.getByTestId('send-note').click();
  },
  close: async (page, state, text, mail) => {
    await page.getByTestId('detail-options').click();
    await page.getByRole('menuitem', { name: new Map([['Resuelto', 'Resolver solicitud'], ['Cancelado', 'Cancelar solicitud']]).get(state) ?? state }).click();
    const form = sheet(page, /solicitud$/);
    await expect(form.getByLabel('Estado de la solicitud').first()).toHaveValue(state);
    if (mail) await form.getByLabel('¿Notificar por correo electrónico a los usuarios?').check();
    await form.getByLabel('Descripción de la resolución').fill(text);
    await form.getByRole('button', { name: 'Guardar Cambios' }).click();
  },
  reopen: async (page, text) => {
    await page.getByTestId('detail-primary').click();
    await page.getByLabel('Motivo de la reapertura').fill(text);
    await page.getByRole('button', { name: 'Reabrir', exact: true }).click();
  },
  editField: async (page, label, change) => {
    await page.getByRole('button', { name: `Editar ${label}` }).click();
    await change(page);
    await sheet(page, label).getByRole('button', { name: 'Guardar', exact: true }).click();
  },
  tasks: async (page) => {
    await page.getByTestId('detail-options').click();
    await page.getByRole('menuitem', { name: /^(Tareas y responsables|Ver tareas)$/ }).click();
  },
  task: async (page, state, text) => {
    await page.getByTestId('detail-primary').click();
    const form = sheet(page, 'Revisión jurídica');
    await form.getByLabel('Estado de la Tarea').first().click();
    await option(page, state);
    if (text) await form.getByLabel('Descripción de la resolución').fill(text);
    await form.getByRole('button', { name: 'Guardar Cambios' }).click();
  },
};

type Case = { name: string; target: 'request' | 'task'; options: DetailOptions; act: (page: Page, hand: Hand) => Promise<void>; done?: (page: Page) => Promise<void> };
const CASES: Case[] = [
  { name: 'request: note', target: 'request', options: {}, act: (p, h) => h.note(p, '  ¿Ya tiene fecha? ') },
  { name: 'request: note with mail', target: 'request', options: {}, act: (p, h) => h.note(p, 'Quedo atento.', 'Óscar') },
  { name: 'request: resolve', target: 'request', options: { role: 'owner' }, act: (p, h) => h.close(p, 'Resuelto', 'Contrato firmado.') },
  { name: 'request: resolve with mail', target: 'request', options: { role: 'owner' }, act: (p, h) => h.close(p, 'Resuelto', 'Contrato firmado.', true) },
  { name: 'request: cancel', target: 'request', options: { role: 'owner' }, act: (p, h) => h.close(p, 'Cancelado', 'Ya no se necesita.') },
  { name: 'request: return', target: 'request', options: { role: 'owner' }, act: (p, h) => h.close(p, 'Devolver', 'Falta el RUT.') },
  { name: 'request: reopen', target: 'request', options: { status: 7 }, act: (p, h) => h.reopen(p, 'Ya adjunté el RUT.') },
  {
    name: 'request: edit a list field',
    target: 'request',
    options: { role: 'owner' },
    act: (p, h) =>
      h.editField(p, 'Tipo de contrato', async (page) => {
        await page.getByPlaceholder('Seleccione una opción').click();
        await option(page, 'Nuevo');
      }),
  },
  { name: 'request: edit a text field', target: 'request', options: { role: 'owner' }, act: (p, h) => h.editField(p, 'Observación', (page) => page.locator('input[value="Sede norte"]').fill('Sede sur')) },
  {
    name: 'request: delete a file',
    target: 'request',
    options: { role: 'owner' },
    act: async (page) => {
      await page.getByRole('button', { name: 'Eliminar cotizacion.xlsx' }).click();
      await page.getByLabel('Justificación').fill('Se cargó una versión equivocada del documento.');
      await page.getByRole('dialog', { name: 'Eliminar documento' }).getByRole('button', { name: 'Eliminar', exact: true }).click();
    },
  },
  { name: 'request: upload a file', target: 'request', options: {}, act: (page) => page.locator('input[type=file][multiple]').last().setInputFiles({ name: 'soporte.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') }) },
  {
    name: 'request: reassign a task and send a reminder',
    target: 'request',
    options: { role: 'owner' },
    act: async (page, h) => {
      await h.tasks(page);
      const dialog = page.getByRole('dialog', { name: /Tareas Asignadas/ });
      await dialog.getByTestId('task-reminder').click();
      await dialog.locator('input.mantine-Select-input').first().click();
      await option(page, 'Lina Prado');
    },
  },
  { name: 'task: note', target: 'task', options: { role: 'assignee' }, act: (p, h) => h.note(p, 'En revisión.') },
  { name: 'task: start', target: 'task', options: { role: 'assignee', taskStatus: 4 }, act: (p, h) => h.task(p, 'En progreso') },
  { name: 'task: resolve', target: 'task', options: { role: 'assignee' }, act: (p, h) => h.task(p, 'Resuelto', 'Revisado y aprobado.') },
  { name: 'task: cancel', target: 'task', options: { role: 'assignee' }, act: (p, h) => h.task(p, 'Cancelado') },
  { name: 'task: resolve without text sends nothing', target: 'task', options: { role: 'assignee' }, act: (p, h) => h.task(p, 'Resuelto'), done: (page) => expect(page.getByText('No se puede cerrar la tarea ya que no hay descripción de la resolución.').first()).toBeVisible() },
  { name: 'task: edit a text field', target: 'task', options: { role: 'assignee' }, act: (p, h) => h.editField(p, 'Observación', (page) => page.locator('input[value="Sede norte"]').fill('Sede sur')) },
];

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

const LAYOUTS = [
  { name: 'computer', viewport: { width: 1280, height: 900 }, hand: computer },
  { name: 'phone', viewport: { width: 390, height: 844 }, hand: phone },
];

for (const layout of LAYOUTS) {
  test.describe(layout.name, () => {
    test.use({ viewport: layout.viewport });
    for (const c of CASES) {
      test(`${c.name}: sends what the recorded page sent`, async ({ page }) => {
        // The page sends no mail when the build has no mail service (next.config.ts puts API_EMAIL in the bundle).
        test.skip(c.name.endsWith('with mail') && !process.env.API_EMAIL, 'Needs a build and a run with API_EMAIL; any value works, the mail is simulated');
        const { calls } = await openDetail(page, c.target, c.options);
        await expect(page.getByText(`#${c.target === 'task' && layout.name === 'computer' ? TASK_ID : REQUEST_ID}`).first()).toBeVisible();
        await c.act(page, layout.hand);
        await c.done?.(page);
        if (process.env.RECORD_CALLS) {
          await page.waitForTimeout(1500);
          recorded[c.name] = calls;
          writeFileSync(RECORDING, `${JSON.stringify(recorded, null, 2)}\n`);
          return;
        }
        await expect.poll(() => calls.length).toBe(recorded[c.name].length);
        await page.waitForTimeout(400);
        expect(JSON.stringify(calls)).toBe(JSON.stringify(recorded[c.name]));
      });
    }
  });
}
