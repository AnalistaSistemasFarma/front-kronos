import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { encode } from 'next-auth/jwt';

/** Org chart of the agents with a signed session and a simulated API: phone and desktop, no database. */

const ADMIN = { email: 'admin@example.com', name: 'Admin', id: 'u-admin', role: 'admin' };
const TOPICS = [{ id: 'requests', label: 'Solicitudes y casos', byCompany: true, explicit: false }];
const agent = (code: string, name: string, companies: string[], canReceive = true) => ({
  code, name, avatarUrl: null, avatarVersion: null, area: 'Pruebas', operator: null, connected: true, canReceive, blocked: false, companies, allCompanies: false,
});
const AGENTS = [agent('lead', 'Agente guía', ['GSS', 'KELAB'], false), agent('demo', 'Agente demo', ['GSS']), agent('other', 'Otro agente', ['KELAB'])];
const LINE = { from: 'lead', to: 'demo', allTopics: true, topics: [], maxPerDay: 20, endsAt: null };
const ONE_WAY = { ...LINE, from: 'demo', to: 'other' };
const OTHER_WAY = { from: 'other', to: 'demo', allTopics: false, topics: [{ topic: 'requests', companies: ['KELAB'] }], maxPerDay: 5, endsAt: null };

async function signIn(context: BrowserContext, baseURL: string) {
  const token = await encode({ secret: process.env.NEXTAUTH_SECRET!, token: { email: ADMIN.email, name: ADMIN.name, sub: ADMIN.id, kronosUserId: ADMIN.id, role: ADMIN.role } });
  await context.addCookies([{ name: 'next-auth.session-token', value: token, domain: new URL(baseURL).hostname, path: '/', httpOnly: true, sameSite: 'Lax' }]);
}

const PAIR = { from: 'lead', to: 'demo', fromName: 'Agente guía', toName: 'Agente demo', person: 'Admin', at: '2026-12-30T15:00:00.000Z' };
const QUESTION = { ...PAIR, id: 7, topic: 'requests', topicLabel: 'Solicitudes y casos', company: 'GSS', route: 'direct', status: 'answered', result: null, decision: null, decidedBy: null, decidedAt: null, seconds: 20 };
const REPORT = { ...QUESTION, id: 9, at: '2026-12-30T16:00:00.000Z', topicLabel: 'Reporte de prueba', status: 'received', seconds: null, urgent: false, told: 1, toldAt: null, seenAt: null };
const TEXTS = { question: 'Pregunta completa de la prueba, con todo su texto.', answer: 'Respuesta completa de la prueba.', textUntil: '2027-03-30T15:00:00.000Z' };

async function simulate(page: Page, canEdit = true, canReadTexts = false, reports: unknown[] = [], org: Record<string, unknown> = {}) {
  const saved: Array<Record<string, unknown>> = [];
  await page.route('**/api/auth/session', (r) => r.fulfill({ json: { user: ADMIN, expires: '2099-01-01T00:00:00Z' } }));
  await page.route('**/api/chat/talks**', async (r) => {
    if (r.request().method() === 'POST') {
      saved.push(r.request().postDataJSON());
      if (r.request().postDataJSON().action === 'texts') return r.fulfill({ json: TEXTS });
      if (r.request().postDataJSON().action === 'report-text') return r.fulfill({ json: { text: 'Reporte completo de la prueba.', textUntil: TEXTS.textUntil } });
      return r.fulfill({ json: { ok: true, saved: r.request().postDataJSON() } });
    }
    if (r.request().url().includes('org=1')) {
      return r.fulfill({ json: { agents: AGENTS, bosses: { demo: 'lead' }, lines: [LINE, ONE_WAY, OTHER_WAY], blocked: [{ from: 'lead', to: 'other' }], topics: TOPICS, history: [], version: 'v1', canEdit, ...org } });
    }
    const permission = { ...LINE, fromName: 'Agente guía', toName: 'Agente demo', blocked: false, today: 0, lastUse: null, changedBy: 'Admin', changedAt: '2026-12-30T18:00:00.000Z' };
    const excerpt = canReadTexts && r.request().url().includes('texts=1') ? { text: '¿Cuántas solicitudes hay?', answer: 'Hay tres.' } : undefined;
    return r.fulfill({ json: { agents: AGENTS, topics: TOPICS, companies: ['OLP'], permissions: [permission], questions: [{ ...QUESTION, excerpt }], reports, canReadTexts, canEdit, timeoutSeconds: 180 } });
  });
  return saved;
}

/** Clicks the line itself, at a point where no card or dot is over it. */
async function clickLine(page: Page, key: string) {
  const point = await page.getByTestId(`org-hit-${key}`).evaluate((el) => {
    const path = el as unknown as SVGPathElement;
    for (const part of [0.3, 0.7, 0.2, 0.8, 0.4, 0.6, 0.1, 0.9]) {
      const at = path.getPointAtLength(path.getTotalLength() * part).matrixTransform(path.getScreenCTM()!);
      if (document.elementFromPoint(at.x, at.y) === el) return { x: at.x, y: at.y };
    }
    return null;
  });
  expect(point).not.toBeNull();
  await page.mouse.click(point!.x, point!.y);
}

test.describe('Agent org chart', () => {
  test.skip(!process.env.NEXTAUTH_SECRET, 'Needs NEXTAUTH_SECRET to sign the session');

  test('desktop: search with the keyboard, change a line, review and save', async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(context, baseURL!);
    const saved = await simulate(page);
    await page.goto('/process/chat/controls/talks');
    await expect(page.getByTestId('org-card-lead')).toBeVisible();

    const search = page.getByRole('searchbox');
    await search.fill('otro');
    await search.press('Enter');
    const panel = page.getByLabel('Detalle', { exact: true });
    await expect(panel).toContainText('Otro agente');
    await expect.poll(() => panel.evaluate((el) => el.contains(document.activeElement))).toBe(true);

    await search.fill('kelab');
    await expect(page.getByTestId('org-card-lead')).toContainText('GSS y 1 más');

    await search.fill('');
    await page.getByTestId('org-dot-lead|demo').click();
    await panel.getByRole('radio', { name: 'Sin línea. No se comunican' }).check();
    await page.getByRole('button', { name: 'Revisar y guardar' }).click();
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0]).toMatchObject({ action: 'org-save', version: 'v1', lines: [{ from: 'lead', to: 'demo', open: false }] });
  });

  test('desktop: one agent shows only its lines, and the whole line opens what the two agents can talk about', async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(context, baseURL!);
    await simulate(page);
    await page.goto('/process/chat/controls/talks');
    await expect(page.getByTestId('org-card-lead')).toBeVisible();
    const summary = page.getByTestId('org-summary');

    await clickLine(page, 'lead|demo');
    await expect(summary).toContainText('Agente guía le puede preguntar a Agente demo');
    await expect(summary).toContainText('Todos los temas');
    await expect(summary).toContainText('Nunca se comparte');

    // Nobody selected: only the hierarchy, and each card says how many agents it talks with.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('org-hit-demo|other')).toHaveCount(0);
    await expect(page.getByTestId('org-talks-demo')).toHaveText('Habla con 2');
    await expect(page.getByTestId('org-talks-other')).toHaveText('Habla con 1');

    // The panel of the agent has its lines in words.
    await page.getByTestId('org-card-demo').click();
    await expect(page.getByTestId('org-line-demo-other')).toContainText('Otro agente');
    await expect(page.getByTestId('org-hit-demo|other')).toHaveCount(1);

    // The dotted line, with different rules in each direction.
    await clickLine(page, 'demo|other');
    await expect(page.getByTestId('org-summary-demo-other')).toContainText('Todos los temas');
    await expect(page.getByTestId('org-summary-other-demo')).toContainText('Solo');
    await expect(page.getByTestId('org-summary-other-demo')).toContainText('5 preguntas');

    await page.getByRole('radio', { name: 'Sin línea. No se comunican' }).check();
    await expect(summary).toContainText('Hay cambios sin guardar');
    await expect(page.getByTestId('org-summary-demo-other')).toBeVisible();

    await page.getByTestId('org-back').click();
    await expect(page.getByTestId('org-line-demo-other').or(page.getByTestId('org-back')).first()).toBeVisible();
    await expect(summary).toHaveCount(0);
  });

  test('phone: a list without side scroll, and the undo message of a permission does not break the page', async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(context, baseURL!);
    const saved = await simulate(page);
    await page.goto('/process/chat/controls/talks');
    await expect(page.getByTestId('org-row-demo').or(page.getByTestId('org-card-demo')).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await expect(page.getByTestId('org-talks-demo')).toHaveText('Habla con 2');
    await page.getByTestId('org-row-line-lead-demo').click();
    await expect(page.getByTestId('org-summary')).toContainText('Agente guía le puede preguntar a Agente demo');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('org-summary')).toHaveCount(0);

    await page.getByRole('tab', { name: 'Permisos' }).click();
    await page.getByRole('switch').first().click({ force: true });
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await expect.poll(() => saved.length).toBe(2);
    // Each change says what the person saw, so the server can refuse an old one.
    expect(saved[0]).toMatchObject({ before: { blocked: false } });
    expect(saved[1]).toMatchObject({ blocked: false, before: { blocked: true } });
    await expect(page.getByRole('tab', { name: 'Permisos' })).toBeVisible();
  });

  test('phone: a reader sees the question in the list, and the complete text when it opens', async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(context, baseURL!);
    const sent = await simulate(page, true, true);
    await page.goto('/process/chat/controls/talks');
    await page.getByRole('tab', { name: 'Conversaciones' }).click();
    const row = page.getByTestId('talks-row-question-7');
    await expect(row).toContainText('¿Cuántas solicitudes hay?');
    await expect(row).toContainText('Hay tres.');
    await expect(row).toContainText('Agente guía → Agente demo. Solicitudes y casos. GSS');
    expect(sent).toHaveLength(0);
    await row.click();
    await expect(page.getByText(TEXTS.question)).toBeVisible();
    await expect(page.getByText(TEXTS.answer)).toBeVisible();
    await expect(page.getByText('Su lectura quedó registrada.')).toBeVisible();
    expect(sent).toEqual([{ action: 'texts', id: 7 }]);
  });

  test('phone: the tabs stay in one line with their margin, also with a wide font', async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(context, baseURL!);
    await simulate(page);
    await page.goto('/process/chat/controls/talks');
    await expect(page.getByTestId('org-row-demo')).toBeVisible();
    for (const font of ['', 'Verdana, "DejaVu Sans", sans-serif']) {
      if (font) await page.addStyleTag({ content: `[role=tab] { font-family: ${font} !important; letter-spacing: 1px !important; }` });
      for (const width of [320, 375, 390, 430]) {
        await page.setViewportSize({ width, height: 844 });
        // From the chart the header is a new one, so its line starts at the first tab.
        await page.getByRole('tab', { name: 'Organigrama' }).click();
        await page.getByRole('tab', { name: 'Conversaciones' }).click();
        await expect(page.getByTestId('talks-row-question-7')).toBeVisible();
        const seen = await page.getByRole('tablist').evaluate((line) => {
          const box = line.getBoundingClientRect();
          const all = [...line.children].map((t) => ({ rect: t.getBoundingClientRect(), fits: t.scrollWidth <= t.clientWidth && parseFloat(getComputedStyle(t).paddingRight) >= 8 }));
          const last = all[all.length - 1].rect;
          return { fits: all.every((t) => t.fits), oneLine: all.every((t) => t.rect.top === all[0].rect.top), selectedInView: last.right <= box.right + 1 && last.left >= box.left - 1, pageScrolls: document.documentElement.scrollWidth > window.innerWidth };
        });
        expect(seen, `${width}px ${font}`).toEqual({ fits: true, oneLine: true, selectedInView: true, pageScrolls: false });
      }
    }
  });

  test('desktop: a refresh from another tab does not ask for the texts', async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(context, baseURL!);
    await simulate(page, true, true);
    const reads: boolean[] = [];
    page.on('request', (r) => { if (r.method() === 'GET' && r.url().includes('/api/chat/talks') && !r.url().includes('org=1')) reads.push(r.url().includes('texts=1')); });
    const row = page.getByTestId('talks-row-question-7');
    await page.goto('/process/chat/controls/talks');
    await expect(page.getByTestId('org-card-lead')).toBeVisible();
    await page.getByRole('tab', { name: 'Conversaciones' }).click();
    await expect(row).toContainText('Hay tres.');
    expect(reads.at(-1)).toBe(true);

    // The chart saves, and that refreshes the hidden list.
    await page.getByRole('tab', { name: 'Organigrama' }).click();
    let before = reads.length;
    await page.getByTestId('org-dot-lead|demo').click();
    await page.getByRole('radio', { name: 'Sin línea. No se comunican' }).check();
    await page.getByRole('button', { name: 'Revisar y guardar' }).click();
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await expect.poll(() => reads.length).toBeGreaterThan(before);
    expect(reads.slice(before)).not.toContain(true);

    // A change in Permisos refreshes it too.
    await page.getByRole('tab', { name: 'Permisos' }).click();
    before = reads.length;
    await page.getByRole('switch').first().click({ force: true });
    await expect.poll(() => reads.length).toBeGreaterThan(before);
    expect(reads.slice(before)).not.toContain(true);

    // The texts come back with the list.
    await page.getByRole('tab', { name: 'Conversaciones' }).click();
    await expect(row).toContainText('Hay tres.');
    expect(reads.at(-1)).toBe(true);
  });

  test('desktop: only a choice of the person loads the complete text, not the item that opens itself', async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(context, baseURL!);
    const sent = await simulate(page, true, true, [REPORT]);
    await page.goto('/process/chat/controls/talks');
    await expect(page.getByTestId('org-card-lead')).toBeVisible();
    await page.getByRole('tab', { name: 'Conversaciones' }).click();
    const panel = page.getByTestId('talks-view').getByLabel('Detalle', { exact: true });
    const readButton = page.getByTestId('talks-read');
    const search = page.getByRole('searchbox');

    // The report opens itself, then the search and the filter change the first item.
    await expect(panel).toContainText('Agente guía reportó a Agente demo');
    await search.fill('solicitudes');
    await expect(panel).toContainText('Agente guía preguntó a Agente demo');
    await search.fill('');
    await expect(panel).toContainText('Agente guía reportó a Agente demo');
    await page.getByRole('button', { name: 'Opciones' }).click();
    await page.getByRole('menuitem', { name: 'Solo preguntas' }).click();
    await expect(panel).toContainText('Agente guía preguntó a Agente demo');
    await page.waitForTimeout(300);
    expect(sent).toEqual([]);
    await expect(readButton).toHaveText('Leer pregunta y respuesta');

    // A click on the row that is already open reads it one time.
    const row = page.getByTestId('talks-row-question-7');
    await row.click();
    await expect(panel).toContainText(TEXTS.question);
    await row.click();
    await page.getByRole('button', { name: 'Limpiar' }).click();
    await expect(panel).toContainText(TEXTS.question);
    expect(sent).toEqual([{ action: 'texts', id: 7 }]);

    // The chosen row leaves with a search and comes back: that is not a new choice.
    await search.fill('reporte');
    await expect(readButton).toHaveText('Leer el reporte');
    await search.fill('');
    await expect(readButton).toHaveText('Leer pregunta y respuesta');
    await page.waitForTimeout(300);
    expect(sent).toHaveLength(1);

    // The button and the keyboard are choices too.
    await readButton.click();
    await expect(panel).toContainText(TEXTS.question);
    expect(sent).toHaveLength(2);
    await page.getByTestId('talks-row-report-9').press('Enter');
    await expect(panel).toContainText('Reporte completo de la prueba.');
    expect(sent.slice(2)).toEqual([{ action: 'report-text', id: 9 }]);
  });

  test('phone: another person keeps the row without texts', async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(context, baseURL!);
    const sent = await simulate(page);
    const asked: string[] = [];
    page.on('request', (r) => { if (r.url().includes('texts=1')) asked.push(r.url()); });
    await page.goto('/process/chat/controls/talks');
    await page.getByRole('tab', { name: 'Conversaciones' }).click();
    const row = page.getByTestId('talks-row-question-7');
    await expect(row).toContainText('Agente guía preguntó a Agente demo');
    await row.click();
    await expect(page.getByText('Usted no está en la lista de personas que pueden leer')).toBeVisible();
    expect(sent).toHaveLength(0);
    expect(asked).toHaveLength(0);
  });

  test('phone: open by default says it without lines, and closing a pair saves it', async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(context, baseURL!);
    const saved = await simulate(page, true, false, [], { lines: [LINE], blocked: [], defaults: { lead: ['other'], demo: ['other'], other: ['demo'] } });
    await page.goto('/process/chat/controls/talks');
    await page.getByTestId('org-row-demo').click();
    const free = page.getByText('Abierto por defecto: 1 agente');
    await expect(free).toHaveCount(2);
    await free.first().click();
    await page.getByTestId('org-default-other').first().click();
    await expect(page.getByTestId('org-default-note')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.getByRole('radio', { name: 'No se comunican' }).check();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Revisar y guardar' }).click();
    await expect(page.getByText('Se bloquea: Agente demo le puede preguntar a Otro agente')).toBeVisible();
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0]).toMatchObject({ action: 'org-save', lines: [{ from: 'demo', to: 'other', open: false }, { from: 'other', to: 'demo', open: false }] });
  });

  test('phone: a closed pair opens again from the panel of the agent and returns to the default', async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(context, baseURL!);
    const saved = await simulate(page, true, false, [], { lines: [LINE], blocked: [{ from: 'demo', to: 'other' }], defaults: { lead: ['other'], other: ['demo'] } });
    await page.goto('/process/chat/controls/talks');
    await page.getByTestId('org-row-demo').click();
    await expect(page.getByText('Cerrado: 1 agente')).toBeVisible();
    await expect(page.getByTestId('org-shut-demo-other')).toBeVisible();
    await page.getByRole('button', { name: 'Volver a abrir: Agente demo le puede preguntar a Otro agente' }).click();
    await expect(page.getByText('Cerrado: 1 agente')).toHaveCount(0);
    await expect(page.getByText('Abierto por defecto: 1 agente')).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Revisar y guardar' }).click();
    await expect(page.getByText('Se quita un bloqueo. Vuelve a Abierto por defecto: Agente demo le puede preguntar a Otro agente')).toBeVisible();
    await page.getByTestId('org-unblock').check();
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0]).toMatchObject({ action: 'org-save', lines: [{ from: 'demo', to: 'other', open: true, allTopics: true, topics: [], maxPerDay: 1000, endsAt: null, unblock: true }] });
  });

  test('phone: an agent with a general block does not say open by default for its own questions', async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(context, baseURL!);
    const agents = AGENTS.map((a) => (a.code === 'demo' ? { ...a, blocked: true } : a));
    await simulate(page, true, false, [], { agents, lines: [], blocked: [], defaults: { lead: ['demo', 'other'], other: ['demo'] } });
    await page.goto('/process/chat/controls/talks');
    await page.getByTestId('org-row-demo').click();
    await expect(page.getByText('Le pueden preguntar', { exact: false }).first()).toBeVisible();
    await expect(page.getByText(/Abierto por defecto: \d/)).toHaveCount(1);
    await expect(page.getByRole('button', { name: /Volver a abrir/ })).toHaveCount(0);
  });

  test('a person who cannot configure only reads', async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(context, baseURL!);
    await simulate(page, false);
    await page.goto('/process/chat/controls/talks');
    await page.getByTestId('org-dot-lead|demo').click();
    await expect(page.getByLabel('Detalle', { exact: true })).toContainText('Agente guía le puede preguntar a Agente demo');
    await expect(page.getByTestId('org-summary')).toContainText('Nunca se comparte');
    await expect(page.getByRole('radio')).toHaveCount(0);
  });
});
