import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { openDetail, REQUEST_ID, shotDetail } from './detail-mock';
import { openForm } from './form-mock';

/** Legalization of a payment request, read by an agent in its own task. Invented data: neither SAP nor an agent is called. */
const VIEWPORTS = [['phone', { width: 390, height: 844 }], ['computer', { width: 1440, height: 900 }]] as const;
const COLUMNS = [['Fecha Factura', 'date'], ['NIT', 'text'], ['Nombre del Tercero', 'text'], ['Concepto', 'text'], ['Valor', 'money'], ['Número de Factura', 'text'], ['Base', 'money'], ['Impuesto', 'text'], ['Valor Impuesto', 'money'], ['Centro de Costo', 'text'], ['Observación', 'text']]
  .map(([label, type], i) => ({ key: `col_${i + 1}`, label, type, required: false }));
const ROWS = [{ col_1: '2026-12-07', col_2: '900300400', col_3: 'CAFE DEMO', col_4: 'ALIMENTACION', col_5: 11900, col_6: 'CEM-1641', col_7: 10000, col_8: 'IVA 19 %', col_9: 1900, col_10: '8000', col_11: 'Refrigerio de la visita al cliente' }];
const EMPTY = { applies: true, canCreate: true, reader: null as string | null, columns: COLUMNS, rows: [] as object[], invoicesTotal: 0, amount: 11900, draft: null as object | null, problems: [] as string[], suppliers: [] as object[], warnings: [] as string[] };
const READ = { ...EMPTY, rows: ROWS, invoicesTotal: 11900 };
const DRAFT = { number: 794, state: 'Borrador', journal: '', total: 11900, lines: 1, complete: true };
type View = typeof EMPTY;

/** `views`: what each query answers, in order; the last one stays. */
async function openTask(page: Page, views: View[], result: View = views[views.length - 1]) {
  const posts: Record<string, unknown>[] = [];
  await openDetail(page, 'task', { role: 'assignee', kind: 'payment' });
  let query = 0;
  await page.route(/\/api\/legalizations\/draft/, (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: views[Math.min(query++, views.length - 1)] });
    posts.push(r.request().postDataJSON());
    return r.fulfill({ json: result });
  });
  await page.reload();
  return { posts, card: page.getByTestId('legalization').filter({ visible: true }) };
}

test.skip(REMOTO || !SECRET, 'Needs the local server with a test secret.');
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

for (const [name, viewport] of VIEWPORTS) {
  test.describe(name, () => {
    test.use({ viewport });

    test('accounting finds the draft, what to look at and the invoices', async ({ page }) => {
      const { card } = await openTask(page, [{ ...READ, amount: 15000, draft: DRAFT, warnings: ['CAFE DEMO CEM-1641: El asistente tiene dudas con el concepto, el impuesto o el centro de costo.'] }]);
      await expect(card).toContainText('Número 794 · 1 línea · $ 11.900');
      await expect(card).toContainText('Las facturas suman $ 11.900 y la solicitud pide $ 15.000.');
      await expect(card).toContainText('El asistente tiene dudas');
      await expect(card.getByRole('button', { name: /Leer|Corregir|Crear/ })).toHaveCount(0);
      await card.scrollIntoViewIfNeeded();
      await shotDetail(page, `agent-draft-${name}`);
      // The complete table is there without asking for it.
      await expect(card.getByRole('cell', { name: 'CAFE DEMO' })).toBeVisible();
      for (const { label } of COLUMNS) await expect(card.locator('thead th').filter({ hasText: label }).first()).toBeAttached();
      const first = card.locator('thead th').first();
      await first.scrollIntoViewIfNeeded();
      const before = (await first.boundingBox())!.width;
      const edge = (await first.getByRole('separator').boundingBox())!;
      await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
      await page.mouse.down();
      await page.mouse.move(edge.x + edge.width / 2 + 90, edge.y + edge.height / 2, { steps: 5 });
      await page.mouse.up();
      expect((await first.boundingBox())!.width).toBeGreaterThan(before + 70);
      await shotDetail(page, `agent-table-${name}`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    });

    test('the rows are corrected by hand when something is missing', async ({ page }) => {
      const { posts, card } = await openTask(page, [{ ...READ, problems: ['Fila 1: falta el centro de costo o no está activo en SAP.'] }], { ...READ, draft: DRAFT });
      await expect(card).toContainText('Fila 1: falta el centro de costo');
      await card.getByRole('button', { name: 'Corregir' }).click();
      await card.locator('input[value="CAFE DEMO"]').fill('CAFE NUEVO');
      await card.getByRole('button', { name: 'Guardar y crear borrador' }).click();
      await expect(card).toContainText('Número 794');
      expect(posts).toEqual([{ requestId: REQUEST_ID, rows: [{ ...ROWS[0], col_3: 'CAFE NUEVO' }] }]);
    });
  });
}

test('while the agent reads, the card follows it by itself', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { posts, card } = await openTask(page, [{ ...EMPTY, reader: 'Agente Tina' }, { ...EMPTY, reader: 'Agente Tina' }, { ...READ, suppliers: [{ nit: '900300400', name: 'CAFE DEMO' }] }]);
  await expect(card).toContainText('Agente Tina está leyendo las facturas');
  await expect(card.getByRole('button')).toHaveCount(0);
  await shotDetail(page, 'agent-reading');
  await expect(card).toContainText('Falta crear un proveedor en SAP', { timeout: 30_000 });
  await expect(card).toContainText('CAFE DEMO · NIT 900300400');
  expect(posts).toEqual([]);
});

test('the invoices can be given to the agent again', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { posts, card } = await openTask(page, [{ ...EMPTY, problems: ['La solicitud no tiene facturas adjuntas en PDF, Word o imagen.'] }], { ...EMPTY, reader: 'Agente Tina' });
  await card.getByRole('button', { name: 'Leer facturas' }).click();
  await expect(card).toContainText('Agente Tina está leyendo');
  expect(posts).toEqual([{ requestId: REQUEST_ID, read: true }]);
});

test('who asks for the payment does not see the table that the agent fills', async ({ page }) => {
  await openForm(page);
  const field = (id: number, filledAtTask?: number) => ({ id, field_label: filledAtTask ? 'Tabla Legalizaciones' : 'Tabla de apoyo', field_type: 'table', required: true, conditions: [], options: [], config_json: JSON.stringify({ columns: COLUMNS, ...(filledAtTask ? { filledAtTask } : {}) }) });
  await page.route(/\/api\/requests-general\/process-fields/, (r) => r.fulfill({ json: [field(30, 249), field(31)] }));
  await page.route(/\/api\/requests-general\/process-files/, (r) => r.fulfill({ json: [] }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Crear Nueva Solicitud' }).click();
  const root = page.getByRole('dialog');
  for (const [label, option] of [['Categoría', 'Financiera'], ['Proceso', /^Solicitud de Pago/]] as const) {
    await root.getByLabel(label, { exact: false }).first().click();
    await page.getByRole('option', { name: option }).click();
  }
  await expect(root.getByText('Tabla de apoyo').first()).toBeVisible();
  await expect(root.getByText('Tabla Legalizaciones')).toHaveCount(0);
});
