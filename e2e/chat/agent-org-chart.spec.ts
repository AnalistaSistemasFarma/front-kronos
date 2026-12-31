import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { encode } from 'next-auth/jwt';

/** Org chart of the agents with a signed session and a simulated API: phone and desktop, no database. */

const ADMIN = { email: 'admin@example.com', name: 'Admin', id: 'u-admin', role: 'admin' };
const TOPICS = [{ id: 'requests', label: 'Solicitudes y casos', byCompany: true, explicit: false }];
const agent = (code: string, name: string, canReceive = true) => ({
  code, name, avatarUrl: null, avatarVersion: null, area: 'Pruebas', operator: null, connected: true, canReceive, blocked: false,
});
const AGENTS = [agent('lead', 'Agente guía', false), agent('demo', 'Agente demo'), agent('other', 'Otro agente')];
const LINE = { from: 'lead', to: 'demo', allTopics: true, topics: [], maxPerDay: 20, endsAt: null };

async function signIn(context: BrowserContext, baseURL: string) {
  const token = await encode({ secret: process.env.NEXTAUTH_SECRET!, token: { email: ADMIN.email, name: ADMIN.name, sub: ADMIN.id, kronosUserId: ADMIN.id, role: ADMIN.role } });
  await context.addCookies([{ name: 'next-auth.session-token', value: token, domain: new URL(baseURL).hostname, path: '/', httpOnly: true, sameSite: 'Lax' }]);
}

async function simulate(page: Page, canEdit = true) {
  const saved: Array<Record<string, unknown>> = [];
  await page.route('**/api/auth/session', (r) => r.fulfill({ json: { user: ADMIN, expires: '2099-01-01T00:00:00Z' } }));
  await page.route('**/api/chat/talks**', async (r) => {
    if (r.request().method() === 'POST') {
      saved.push(r.request().postDataJSON());
      return r.fulfill({ json: { ok: true } });
    }
    if (r.request().url().includes('org=1')) {
      return r.fulfill({ json: { agents: AGENTS, bosses: { demo: 'lead' }, lines: [LINE], topics: TOPICS, history: [], version: 'v1', canEdit } });
    }
    const permission = { ...LINE, fromName: 'Agente guía', toName: 'Agente demo', blocked: false, today: 0, lastUse: null, changedBy: 'Admin', changedAt: '2026-12-30T18:00:00.000Z' };
    return r.fulfill({ json: { agents: AGENTS, topics: TOPICS, companies: ['OLP'], permissions: [permission], questions: [], reports: [], canReadTexts: false, canEdit, timeoutSeconds: 180 } });
  });
  return saved;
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

    await page.getByTestId('org-dot-lead|demo').click();
    await panel.getByRole('radio', { name: 'Sin línea. No se comunican' }).check();
    await page.getByRole('button', { name: 'Revisar y guardar' }).click();
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0]).toMatchObject({ action: 'org-save', version: 'v1', lines: [{ from: 'lead', to: 'demo', open: false }] });
  });

  test('phone: a list without side scroll, and the undo message of a permission does not break the page', async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(context, baseURL!);
    const saved = await simulate(page);
    await page.goto('/process/chat/controls/talks');
    await expect(page.getByTestId('org-row-demo').or(page.getByTestId('org-card-demo')).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.getByRole('tab', { name: 'Permisos' }).click();
    await page.getByRole('switch').first().click({ force: true });
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await expect.poll(() => saved.length).toBe(2);
    await expect(page.getByRole('tab', { name: 'Permisos' })).toBeVisible();
  });

  test('a person who cannot configure only reads', async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(context, baseURL!);
    await simulate(page, false);
    await page.goto('/process/chat/controls/talks');
    await page.getByTestId('org-dot-lead|demo').click();
    await expect(page.getByLabel('Detalle', { exact: true })).toContainText('Agente guía puede preguntarle a Agente demo');
    await expect(page.getByRole('radio')).toHaveCount(0);
  });
});
