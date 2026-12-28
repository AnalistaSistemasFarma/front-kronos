import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { openForm, TABLE_COLUMNS, type Sent } from './form-mock';

/**
 * What the form sends, compared with a recording made on the form of 2026-12-25, before its logic moved to
 * lib/requests-general/requestForm.ts and before the phone form existed. The computer and the phone must send the
 * same bytes. RECORD_PAYLOADS=1 writes the file again: only for a change of the contract that was agreed on.
 */
const RECORDING = path.join(__dirname, 'request-form-payloads.json');
const recorded: Record<string, Sent> = process.env.RECORD_PAYLOADS ? {} : JSON.parse(readFileSync(RECORDING, 'utf8'));
const pdf = (name: string) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });

type Form = { root: Locator; process: (category: string, name: string) => Promise<void>; yes: (label: string) => Promise<void>; attach: (label: string, file: ReturnType<typeof pdf>) => Promise<void>; link: (url: string) => Promise<void>; submit: () => Promise<void> };

const choose = async (page: Page, root: Locator, label: string, option: string | RegExp) => {
  await root.getByLabel(label, { exact: false }).first().click();
  await page.getByRole('option', { name: option }).click();
};

async function desktop(page: Page, linked: boolean): Promise<Form> {
  if (!linked) await page.getByRole('button', { name: 'Crear Nueva Solicitud' }).click();
  const root = page.getByRole('dialog');
  return {
    root,
    process: async (category, name) => {
      await choose(page, root, 'Categoría', category);
      await choose(page, root, 'Proceso', new RegExp(`^${name}`));
    },
    yes: (label) => choose(page, root, label, 'Sí'),
    attach: async (label, file) => {
      const inputs = root.locator('input[type=file][multiple]');
      const zone = label === 'free' ? inputs.last() : root.locator('div', { has: page.getByText(label, { exact: true }) }).last().locator('xpath=ancestor::div[.//input[@type="file"]][1]//input[@type="file"]').first();
      await zone.setInputFiles(file);
    },
    link: (url) => root.getByPlaceholder('URL (Opcional)...').fill(url),
    submit: () => root.getByRole('button', { name: 'Crear Solicitud' }).click(),
  };
}

async function phone(page: Page, linked: boolean): Promise<Form> {
  if (!linked) await page.getByTestId('requests-new').click();
  const root = page.getByTestId('request-form-phone');
  return {
    root,
    process: async (category, name) => {
      await root.getByRole('button', { name: category }).click();
      await root.getByTestId('process-option').filter({ hasText: name }).click();
    },
    yes: (label) => root.getByRole('group', { name: label }).getByRole('button', { name: 'Sí' }).click(),
    attach: (label, file) => root.locator(label === 'free' ? '[data-testid=file-row][data-title*="rchivo"]' : `[data-testid=file-row][data-title="${label}"]`).locator('input[type=file]').setInputFiles(file),
    link: async (url) => {
      await root.getByRole('button', { name: 'Agregar un enlace' }).click();
      await root.getByLabel('Enlace').fill(url);
    },
    submit: () => root.getByRole('button', { name: 'Crear solicitud' }).click(),
  };
}

const text = (form: Form, label: string, value: string) => form.root.getByLabel(label, { exact: false }).first().fill(value);

async function workbook() {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Datos');
  sheet.addRow(TABLE_COLUMNS.map((c) => c.label));
  sheet.addRow(['Overol', 85000, 'M', 'Sí', '2027-01-20']);
  sheet.addRow(['Casco', '', 'S', 'No', '']);
  sheet.addRow(['Guantes', '', 'XL', '', '']);
  return { name: 'prendas.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await book.xlsx.writeBuffer()) };
}

type Case = { name: string; query?: string; fill: (form: Form, page: Page) => Promise<void> };
const CASES: Case[] = [
  {
    name: 'simple process',
    fill: async (form) => {
      await form.process('Jurídica', 'Concepto jurídico');
      await text(form, 'Asunto', '  Concepto sobre arriendo ');
      await text(form, 'Descripción', 'Necesito un concepto.\nEs para la sede norte. ');
      await form.link('https://example.com/a?b=1');
      await form.attach('free', pdf('soporte ñ.pdf'));
    },
  },
  {
    name: 'fields that depend on others, and required documents',
    fill: async (form, page) => {
      await form.process('Jurídica', 'Contrato con proveedor');
      await text(form, 'Asunto', 'Contrato de aseo');
      await text(form, 'Descripción', 'Renovar el contrato de aseo.');
      await choose(page, form.root, 'Tipo de contrato', 'Nuevo');
      await text(form, 'Motivo del contrato nuevo', 'No debe viajar');
      await form.attach('RUT del proveedor', pdf('no-debe-viajar.pdf'));
      await choose(page, form.root, 'Tipo de contrato', 'Renovación');
      await expect(form.root.getByText('RUT del proveedor')).toHaveCount(0);
      await text(form, 'Contrato anterior', 'C-2025-014');
      await text(form, 'Valor', '48000000');
      await text(form, 'Fecha de inicio', '2027-02-01');
      await form.yes('¿Tiene anticipo?');
      await text(form, 'Plazo en meses', '12');
      await text(form, 'Carpeta compartida', 'https://example.com/carpeta');
      await form.attach('Cotización firmada', pdf('cotizacion.pdf'));
      await form.attach('Borrador del contrato', pdf('borrador.pdf'));
      await form.attach('free', pdf('otro.pdf'));
    },
  },
  {
    name: 'payment with SAP search',
    fill: async (form, page) => {
      await form.process('Financiera', 'Solicitud de Pago');
      await expect(form.root.getByText('Fecha estimada de pago')).toBeVisible();
      await text(form, 'Asunto', 'Pago de aseo');
      await text(form, 'Descripción', 'Factura de diciembre.');
      await text(form, 'Valor a Pagar', '1250000');
      await text(form, 'Acreedor', 'aseo');
      await page.getByRole('option', { name: 'P900 - Aseo Total' }).click();
      await form.attach('Factura', pdf('factura.pdf'));
    },
  },
  {
    name: 'table with Excel and a typed row',
    fill: async (form, page) => {
      await form.process('Gestión humana', 'Dotación');
      await text(form, 'Asunto', 'Dotación enero');
      await text(form, 'Descripción', 'Dotación del equipo nuevo.');
      await form.root.locator('input[type=file][accept^=".xlsx"]').setInputFiles(await workbook());
      await expect(form.root.getByText(/2 fila\(s\) cargada\(s\)/)).toBeVisible();
      await form.root.getByRole('button', { name: 'Agregar fila' }).click();
      await form.root.getByPlaceholder('Escriba…').last().fill('Botas');
      await form.root.getByPlaceholder('0', { exact: true }).last().fill('120000');
      await form.root.getByPlaceholder('Seleccione', { exact: true }).last().click();
      await page.getByRole('option', { name: 'S', exact: true }).click();
      await form.root.getByRole('button', { name: 'Agregar fila' }).click();
    },
  },
  {
    name: 'process 4 labels',
    fill: async (form) => {
      await form.process('Gestión humana', 'Nueva vacante');
      await text(form, 'Cargo', 'Analista');
      await text(form, 'Conocimientos - Experiencia', 'Dos años de experiencia.');
    },
  },
  {
    // The server refuses it: what was sent is compared, and nothing else goes out.
    name: 'process blocked while filling',
    fill: async (form) => {
      await form.process('Financiera', 'Certificación');
      await expect(form.root.getByTestId('process-block-notice')).toBeVisible();
      await text(form, 'Asunto', 'Certificación anual');
      await text(form, 'Descripción', 'Para el banco, antes del viernes.');
      await form.attach('free', pdf('no-debe-subir.pdf'));
    },
  },
  {
    name: 'opened from a task',
    query: '?linkedProcess=101&originTask=77&company=4',
    fill: async (form) => {
      await text(form, 'Asunto', 'Concepto enlazado');
      await text(form, 'Descripción', 'Viene de una tarea.');
    },
  },
];

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

const LAYOUTS: { name: string; viewport: { width: number; height: number }; open: (page: Page, linked: boolean) => Promise<Form> }[] = [
  { name: 'computer', viewport: { width: 1280, height: 900 }, open: desktop },
  { name: 'phone', viewport: { width: 390, height: 844 }, open: phone },
];

for (const layout of LAYOUTS) {
  test.describe(layout.name, () => {
    test.use({ viewport: layout.viewport });
    for (const c of CASES) {
      test(`${c.name}: sends what the recorded form sent`, async ({ page }) => {
        const { sent } = await openForm(page, { query: c.query });
        const form = await layout.open(page, Boolean(c.query));
        await c.fill(form, page);
        await form.submit();
        await expect.poll(() => sent.creations.length).toBe(1);
        const expectedUploads = process.env.RECORD_PAYLOADS ? null : recorded[c.name].uploads.length;
        if (expectedUploads === null) await page.waitForTimeout(1500);
        else await expect.poll(() => sent.uploads.length).toBe(expectedUploads);
        // The files go up at the same time: their order is not part of the contract.
        sent.uploads.sort((a, b) => a.name.localeCompare(b.name));
        if (process.env.RECORD_PAYLOADS) {
          recorded[c.name] = sent;
          writeFileSync(RECORDING, `${JSON.stringify(recorded, null, 2)}\n`);
        } else {
          await expect.poll(() => sent.sapsend).toEqual(recorded[c.name].sapsend);
          // Text of the body, so the order and the types count too.
          expect(JSON.stringify(sent.creations)).toBe(JSON.stringify(recorded[c.name].creations));
          expect(sent.uploads).toEqual(recorded[c.name].uploads);
        }
      });
    }
  });
}
