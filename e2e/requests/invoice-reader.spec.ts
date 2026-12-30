import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { openDetail, REQUEST_ID, shotDetail } from './detail-mock';
import { openForm } from './form-mock';

/** Legalization inside the task of accounting. Invented data: neither SAP nor an agent is called. */
const VIEWPORTS = [['phone', { width: 390, height: 844 }], ['computer', { width: 1440, height: 900 }]] as const;
const COLUMNS = [
  ['Fecha', 'date'], ['NIT', 'text'], ['Nombre del Tercero', 'text'], ['Concepto', 'text'], ['Ciudad', 'text'], ['Valor', 'money'], ['Número de Factura', 'text'], ['Cuenta', 'text'], ['Código Impuesto', 'text'], ['Centro de Costo', 'text'],
].map(([label, type], i) => ({ key: `col_${i + 1}`, label, type, required: false }));
const CATALOG = {
  companyName: 'Nativa Pharma', companyNit: '800100200', habits: [],
  concepts: [{ code: 'B1', name: 'GASTOS DE REPRESENTACION', account: '52950001' }],
  taxCodes: [{ code: 'IV19_CP', name: 'IVA 19 %', rate: 19 }],
  costCenters: [{ code: '8000', name: 'COMERCIAL' }],
};
const invoice = (changes: object = {}) => ({
  fileName: 'cafe.pdf', readable: true, supplierNit: '900300400', supplierName: 'CAFE DEMO', documentNumber: 'CEM-1641', issueDate: '2026-12-07', buyerNit: '800100200', city: '', total: 11900, note: '',
  lines: [{ description: 'Alimentos', conceptCode: 'B1', taxCode: 'IV19_CP', costCenter: '', base: 10000, tax: 1900, confidence: 'high', reason: '' }], ...changes,
});
const VIEW = { applies: true, canCreate: true, isMine: true, agentCode: 'demo', columns: COLUMNS, rows: [] as object[], invoicesTotal: 0, amount: 11900, draft: null as object | null, problems: [] as string[], suppliers: [] as object[] };
const DRAFT = { number: 794, state: 'Borrador', journal: '', total: 11900, lines: 1, complete: true };
type Result = Partial<typeof VIEW>;

async function openTask(page: Page, { view = {}, read = invoice(), registered = true, result = { draft: DRAFT } }: { view?: Result; read?: object; registered?: boolean; result?: Result } = {}) {
  const posts: { requestId: number; rows?: Record<string, unknown>[] }[] = [];
  const messages: string[] = [];
  await openDetail(page, 'task', {
    role: 'assignee', kind: 'payment', files: [{ id: 'f-1', name: 'cafe.pdf', size: 100 }, { id: 'f-2', name: 'relacion.xlsx', size: 100 }],
    fileAnswer: () => ({ contentType: 'application/pdf', body: '%PDF-1.4 test' }),
  });
  await page.route(/\/api\/legalizations(\?|$)/, (r) =>
    r.fulfill({ json: r.request().method() === 'GET' ? { catalog: CATALOG, history: { habits: [], usualCostCenter: { code: '8000', share: 1 } } } : { recorded: {}, suppliers: { '900300400': { registered, city: 'Medellín', usualCostCenter: null, usualConcept: null } } } }));
  await page.route(/\/api\/legalizations\/draft/, (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { ...VIEW, ...view } });
    const body = r.request().postDataJSON();
    posts.push(body);
    const rows = body.rows ?? view.rows ?? [];
    return r.fulfill({ json: { ...VIEW, ...view, rows, invoicesTotal: 11900, problems: [], ...result } });
  });
  await page.route(/\/api\/chat\/access/, (r) => r.fulfill({ json: { canUseChat: true, agents: [{ idAgent: 7, code: 'demo', displayName: 'Agente Demo' }, { idAgent: 8, code: 'other', displayName: 'Otro' }] } }));
  await page.route(/\/api\/chat\/conversations$/, (r) => r.fulfill({ json: { conversation: { id: 70 } } }));
  await page.route(/\/api\/chat\/conversations\/70\/messages/, (r) => {
    if (r.request().method() === 'POST') messages.push((r.request().postDataBuffer() ?? Buffer.from('')).toString('utf8'));
    return r.fulfill({ json: r.request().method() === 'POST' ? { message: { id: 1 } } : { messages: [{ id: 2, role: 'agent', body: `\`\`\`json\n${JSON.stringify({ invoices: [read] })}\n\`\`\`` }] } });
  });
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('legalizations-')).forEach((k) => localStorage.removeItem(k)));
  await page.reload();
  return { posts, messages, card: page.getByTestId('legalization').filter({ visible: true }) };
}

test.skip(REMOTO || !SECRET, 'Needs the local server with a test secret.');
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

for (const [name, viewport] of VIEWPORTS) {
  test.describe(name, () => {
    test.use({ viewport });

    test('opening the task reads the invoices of the request and creates the draft', async ({ page }) => {
      const { posts, messages, card } = await openTask(page);
      await expect(card).toContainText('Agente Demo está leyendo las facturas');
      await shotDetail(page, `legalization-reading-${name}`);
      await expect(card).toContainText('Número 794 · 1 línea · $ 11.900', { timeout: 15_000 });
      expect(posts).toHaveLength(1);
      expect(posts[0].requestId).toBe(REQUEST_ID);
      expect(JSON.stringify(posts[0].rows)).toMatch(/900300400.*Medellín.*11900.*CEM-1641.*52950001.*IV19_CP.*8000/);
      // Only what may be an invoice goes to the agent.
      expect(messages).toHaveLength(1);
      expect(messages[0]).toContain('cafe.pdf');
      expect(messages[0]).not.toContain('relacion.xlsx');
      await card.getByRole('button', { name: 'Ver 1 fila' }).click();
      await expect(card.getByRole('cell', { name: 'CAFE DEMO' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await shotDetail(page, `legalization-draft-${name}`);
    });

    test('with doubts it waits for the person', async ({ page }) => {
      const { posts, card } = await openTask(page, { read: invoice({ total: 20000 }) });
      await expect(card).toContainText('Las líneas no suman el total de la factura.', { timeout: 15_000 });
      expect(posts).toHaveLength(0);
      await card.scrollIntoViewIfNeeded();
      await shotDetail(page, `legalization-review-${name}`);
      await card.getByRole('button', { name: 'Corregir la factura CEM-1641' }).click();
      await card.getByLabel('Total de la factura').fill('11900');
      await card.getByRole('button', { name: 'Guardar', exact: true }).click();
      await card.getByRole('button', { name: 'Guardar y crear borrador' }).click();
      await expect(card).toContainText('Número 794');
      expect(posts).toHaveLength(1);
    });

    test('a supplier that is not in SAP does not stop the reading, only the draft', async ({ page }) => {
      const { posts, card } = await openTask(page, { registered: false, result: { suppliers: [{ nit: '900300400', name: 'CAFE DEMO' }] } });
      await expect(card).toContainText('Falta crear un proveedor en SAP', { timeout: 15_000 });
      await expect(card).toContainText('CAFE DEMO · NIT 900300400');
      expect(posts).toHaveLength(1);
      await card.scrollIntoViewIfNeeded();
      await shotDetail(page, `legalization-suppliers-${name}`);
    });
  });
}

test('it does not read again by itself, nor without the agent of accounting', async ({ page }) => {
  const rows = [{ col_2: '900300400', col_6: 11900 }];
  const { posts, messages, card } = await openTask(page, { view: { rows, invoicesTotal: 11900, amount: 15000, problems: ['Fila 1: falta la cuenta.'] } });
  await expect(card).toContainText('Fila 1: falta la cuenta.');
  await expect(card).toContainText('Las facturas suman $ 11.900 y la solicitud pide $ 15.000.');
  expect(messages).toHaveLength(0);
  await card.getByRole('button', { name: 'Crear borrador' }).click();
  await expect(card).toContainText('Número 794');
  expect(posts).toEqual([{ requestId: REQUEST_ID }]);

  const other = await openTask(page, { view: { agentCode: 'accounting' } });
  await expect(other.card).toContainText('No tienes asignado el asistente de Contabilidad');
  expect(other.messages).toHaveLength(0);
});

test('who asks for the payment does not see the table that accounting fills', async ({ page }) => {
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
