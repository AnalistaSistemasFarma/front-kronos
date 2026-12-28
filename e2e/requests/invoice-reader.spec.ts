import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { openForm } from './form-mock';

/** An agent reads the invoices INSIDE the payment request and fills its table. Invented data, nothing real is called. */
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const CONFIG = JSON.stringify({
  columns: [
    ['Fecha', 'date'], ['NIT', 'text'], ['Nombre del Tercero', 'text'], ['Concepto', 'text'], ['Ciudad', 'text'], ['Valor', 'money'], ['Número de Factura', 'text'], ['Cuenta', 'text'], ['Código Impuesto', 'text'], ['Centro de Costo', 'text'], ['Observación y/o Detalle de Transacción', 'text'],
  ].map(([label, type], i) => ({ key: `col_${i + 1}`, label, type, required: false })),
});
const CATALOG = {
  companyName: 'Nativa Pharma', companyNit: '800100200', habits: [],
  concepts: [{ code: 'B1', name: 'GASTOS DE REPRESENTACION', account: '52950001' }],
  taxCodes: [{ code: 'IV19_CP', name: 'IVA 19 %', rate: 19 }],
  costCenters: [{ code: '8000', name: 'COMERCIAL' }],
};
const ANSWER = {
  invoices: [{
    fileName: 'cafe.pdf', readable: true, supplierNit: '900300400', supplierName: 'CAFE DEMO', documentNumber: 'CEM-1641', issueDate: '2026-12-07', buyerNit: '800100200', city: '', total: 11900, note: '',
    lines: [{ description: 'Alimentos', conceptCode: 'B1', taxCode: 'IV19_CP', costCenter: '', base: 10000, tax: 1900, confidence: 'high', reason: '' }],
  }],
};

async function mock(page: Page, pilot: boolean) {
  await page.route(/\/api\/requests-general\/process-fields/, (r) =>
    r.fulfill({ json: [{ id: 30, field_label: 'Tabla Legalizaciones', field_type: 'table', required: true, conditions: [], options: [], config_json: CONFIG }, { id: 32, field_label: 'Acreedor', field_type: 'sap_business_partners', required: true, conditions: [], options: [] }, { id: 31, field_label: 'Valor a Pagar', field_type: 'money', required: true, conditions: [], options: [] }] }));
  await page.route(/\/api\/requests-general\/process-files/, (r) => r.fulfill({ json: [] }));
  await page.route(/\/api\/legalizations/, (r) => {
    if (r.request().method() === 'POST') return r.fulfill({ json: { recorded: {}, suppliers: { '900300400': { registered: false, city: 'Medellín', usualCostCenter: null, usualConcept: null } } } });
    const params = new URL(r.request().url()).searchParams;
    if (params.has('person')) return r.fulfill({ json: { history: { habits: [], usualCostCenter: params.get('person') === 'P900' ? { code: '8000', share: 1 } : null } } });
    const catalog = params.has('companyId');
    return r.fulfill({ json: catalog ? { catalog: CATALOG } : { companies: pilot ? [{ idCompany: 3, companyName: 'Nativa Pharma' }] : [] } });
  });
  await page.route(/\/api\/chat\/access/, (r) => r.fulfill({ json: { canUseChat: true, agents: [{ idAgent: 7, code: 'demo', displayName: 'Agente Demo' }] } }));
  await page.route(/\/api\/chat\/conversations$/, (r) => r.fulfill({ json: { conversation: { id: 70 } } }));
  await page.route(/\/api\/chat\/conversations\/70\/messages/, (r) =>
    r.fulfill({ json: r.request().method() === 'POST' ? { message: { id: 1 } } : { messages: [{ id: 2, role: 'agent', body: `\`\`\`json\n${JSON.stringify(ANSWER)}\n\`\`\`` }] } }));
}

async function openPayment(page: Page, phone: boolean) {
  if (phone) {
    await page.getByTestId('requests-new').click();
    const root = page.getByTestId('request-form-phone');
    await root.getByRole('button', { name: 'Financiera' }).click();
    await root.getByTestId('process-option').filter({ hasText: 'Solicitud de Pago' }).click();
    return root;
  }
  await page.getByRole('button', { name: 'Crear Nueva Solicitud' }).click();
  const root = page.getByRole('dialog');
  for (const [label, option] of [['Categoría', 'Financiera'], ['Proceso', /^Solicitud de Pago/]] as const) {
    await root.getByLabel(label, { exact: false }).first().click();
    await page.getByRole('option', { name: option }).click();
  }
  return root;
}

test.describe('invoice reader in the payment request', () => {
  test.skip(REMOTO || !SECRET, 'Needs the local server with a test secret.');

  for (const [name, viewport] of [['computer', DESKTOP], ['phone', PHONE]] as const) {
    test(`fills the table and attaches the invoice (${name})`, async ({ page, context, baseURL }, info) => {
      await page.setViewportSize(viewport);
      await sesion(context, baseURL!);
      const { sent } = await openForm(page);
      await mock(page, true);
      const root = await openPayment(page, name === 'phone');
      await root.getByLabel('Acreedor', { exact: false }).first().fill('Aseo');
      await page.getByRole('option', { name: 'P900 - Aseo Total' }).click();
      const reader = root.getByTestId('invoice-reader');
      await reader.getByRole('button', { name: 'Leer facturas' }).click();
      await reader.getByTestId('invoice-files').setInputFiles({ name: 'cafe.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
      await reader.getByRole('button', { name: 'Leer con Agente Demo' }).click();
      await expect(reader.getByText('CAFE DEMO')).toBeVisible();
      await expect(reader.getByText('Centro de costo 8000 sugerido')).toBeVisible();
      await expect(reader.getByText('no está registrado en SAP')).toBeVisible();
      await reader.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`reader-${name}.png`) });
      await reader.getByRole('button', { name: 'Pasar a la tabla' }).click();
      await expect(reader.getByText('cafe.pdf')).toBeVisible();
      await expect(root.locator('input[value="CAFE DEMO"]')).toBeVisible();
      await root.locator('input[value="CAFE DEMO"]').scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`table-${name}.png`) });

      const amount = root.getByLabel('Valor a Pagar').first();
      await expect(amount).toHaveValue('11.900');
      await expect(root.getByTestId('legalization-total')).toHaveText('Total: $ 11.900');
      await amount.fill('20000');
      await root.getByLabel('Asunto', { exact: false }).first().fill('Reembolso de prueba');
      await root.getByLabel('Descripción', { exact: false }).first().fill('Reembolso de una factura de prueba');
      await root.getByRole('button', { name: name === 'phone' ? 'Crear solicitud' : 'Crear Solicitud' }).click();
      await expect(root.getByText('No puede ser mayor que el total de las facturas').first()).toBeVisible();
      expect(sent.creations).toHaveLength(0);
      await amount.fill('11900');
      await root.getByRole('button', { name: name === 'phone' ? 'Crear solicitud' : 'Crear Solicitud' }).click();
      await expect.poll(() => sent.uploads.length).toBe(1);
      expect(sent.uploads[0].name).toBe('cafe.pdf');
      expect(JSON.stringify(sent.creations[0])).toMatch(/Medellín.*CEM-1641.*52950001.*IV19_CP.*8000/);
    });
  }

  test('does not show outside the pilot', async ({ page, context, baseURL }) => {
    await page.setViewportSize(DESKTOP);
    await sesion(context, baseURL!);
    await openForm(page);
    await mock(page, false);
    const root = await openPayment(page, false);
    await expect(root.getByText('Tabla Legalizaciones').first()).toBeVisible();
    await expect(root.getByTestId('invoice-reader')).toHaveCount(0);
  });
});
