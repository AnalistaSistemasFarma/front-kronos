import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { encode } from 'next-auth/jwt';
import contract from '../../lib/agent-controls/__tests__/contract.json';
import { evaluate, switchRules, type Catalog, type ControlRule } from '../../lib/agent-controls/engine';

/** «Controles del agente» with a signed session and a simulated API: desktop and phone, no database. */

const SECRET = process.env.NEXTAUTH_SECRET;
const ADMIN = { email: 'admin@example.com', name: 'Admin', id: 'u-admin', role: 'admin' };
const catalog = contract.catalog as Catalog;
const OWNER = catalog.rules.find((r) => r.effect === 'confirm')!.persons[0];

const OPEN_SITE = { company: 'OLP', kind: 'site', name: 'Sin límite por sitio', access: 'read', limited_by: 'none' };
const MEMORY = {
  spaces: [{ code: 'team', name: 'Equipo', kind: 'team', members: [] }], reads: [{ day: '2026-12-23', place: 'agent:other', reads: 2 }],
  loans: [{ id: 1, owner: 'other', ownerName: 'Otro agente', borrower: 'demo', borrowerName: 'Agente demo', topics: ['cierre-mensual'], access: 'read', reason: 'Prueba', endsAt: '2099-01-01T00:00:00.000Z', createdBy: ADMIN.email }],
  agents: [{ code: 'demo', name: 'Agente demo' }, { code: 'other', name: 'Otro agente' }],
};
const LINKS = {
  links: [{ id: 1, from: 'demo', fromName: 'Agente demo', to: 'other', toName: 'Otro agente', areas: ['erp'], companies: ['OLP'], mode: 'query', maxPerDay: 50, reason: 'Prueba', endsAt: '2099-01-01T00:00:00.000Z', createdBy: ADMIN.email, answered: 3, refused: 1 }],
  targets: [{ code: 'other', name: 'Otro agente', areas: [{ id: 'erp', label: 'ERP' }], companies: ['OLP'] }],
};
const published = {
  ...catalog,
  groups: catalog.groups.map((g) => (g.id === 'erp' ? { ...g, no_connector: ['GSS'] } : g)),
  connections: [{ company: 'OLP', kind: 'site', name: 'Sitio de prueba', access: 'read', limited_by: 'runtime', switch: { kind: 'tool', target: 'erp_query' } }],
  not_connected: ['Función pedida'],
};

async function signIn(context: BrowserContext, baseURL: string) {
  const token = await encode({ secret: SECRET!, token: { email: ADMIN.email, name: ADMIN.name, sub: ADMIN.id, kronosUserId: ADMIN.id, role: ADMIN.role } });
  await context.addCookies([{ name: 'next-auth.session-token', value: token, domain: new URL(baseURL).hostname, path: '/', httpOnly: true, sameSite: 'Lax' }]);
}

async function simulate(page: Page, canManage = true) {
  let rules: Array<ControlRule & { reason: string; created_by: string; created_at: string }> = [];
  let revision = 1;
  const saved: Array<Record<string, unknown>> = [];
  const now = new Date().toISOString();
  await page.route('**/api/auth/session', (r) => r.fulfill({ json: { user: ADMIN, expires: '2099-01-01T00:00:00Z' } }));
  await page.route('**/api/chat/controls**', async (r) => {
    if (r.request().method() === 'GET') {
      if (r.request().url().includes('view=connections')) return r.fulfill({ json: { snapshot: { takenAt: now, agents: [{ agent: 'other', connections: [OPEN_SITE] }] } } });
      if (!new URL(r.request().url()).searchParams.get('agent')) return r.fulfill({ json: { agents: [{ code: 'demo', name: 'Agente demo', enabled: true }], canManage } });
      const agent = {
        code: 'demo', name: 'Agente demo', revision, enabled: true, turnsPerDay: 100, deciderEnabled: true, updatedBy: ADMIN.email, updatedAt: now, catalog: published,
        usage: { turns: 12, stopped: false, account: 0.4 }, appliedRevision: revision, appliedAt: now, lastSeenAt: new Date().toISOString(),
      };
      const history = saved.map((after, i) => ({ id: i, revision: i + 2, action: 'rule-added', before: null, after, changed_by: ADMIN.email, changed_at: now }));
      const blocks = [{ day: '2026-12-23', person: OWNER, tool: catalog.tools[0].name, company: 'none', rule_name: 'default-deny', attempts: 2, last_at: now }];
      return r.fulfill({ json: { agent, rules, history, blocks, people: [{ email: OWNER, name: 'Owner' }], memory: MEMORY, links: LINKS, authors: { [ADMIN.email]: { name: 'Admin Completo', avatarUrl: null, kind: 'person' } }, canManage } });
    }
    const body = r.request().postDataJSON();
    if (body.action === 'test') return r.fulfill({ json: { answer: evaluate(catalog, rules, body), enabled: true } });
    if (body.action === 'disable') rules = rules.filter((x) => x.id !== body.id);
    if (body.action === 'rule') {
      if (body.rule.effect === 'allow' && !body.confirmed) return r.fulfill({ status: 409, json: { error: 'x', needsConfirmation: true } });
      saved.push(body.rule);
      rules = [...rules, { ...body.rule, id: rules.length + 1, created_by: ADMIN.email, created_at: now }];
    }
    if (body.action === 'switch') {
      const own = switchRules(rules, body);
      if (body.on && !body.confirmed) return r.fulfill({ status: 409, json: { error: 'x', needsConfirmation: true } });
      if (body.on) rules = rules.filter((x) => !own.includes(x));
      else rules = [...rules, { ...body, id: 100 + revision, person: '*', access: '*', effect: 'deny', reason: 'x', ends_at: null, created_by: ADMIN.email, created_at: now }];
    }
    revision += 1;
    return r.fulfill({ json: { ok: true, revision } });
  });
  return saved;
}

/** Taps the visible track of a switch; its input has no size. */
const tap = (page: Page, id: string) => page.getByTestId(id).locator('xpath=following-sibling::span[1]').click();

for (const [name, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`agent controls: add, test and remove a rule (${name})`, async ({ page, context, baseURL }, info) => {
    test.skip(!SECRET || Boolean(process.env.E2E_REMOTE), 'needs the local session secret');
    await page.setViewportSize(viewport);
    await signIn(context, baseURL!);
    const saved = await simulate(page);
    await page.goto('/process/chat/controls');
    await expect(page.getByTestId('agent-applied')).toHaveText('Versión 1 aplicada');
    await expect(page.getByTestId('agent-base-policy')).toContainText(catalog.groups[0].label);
    await expect(page.getByTestId('grid-erp-GSS')).toHaveText('Sin conector');
    await expect(page.getByTestId('agent-connections')).toContainText('Sitio de prueba');
    await expect(page.getByTestId('agent-memory-mode')).toHaveText('Memoria prestada');
    await expect(page.getByTestId('agent-memory-loan')).toContainText('Recibe de Otro agente: cierre-mensual');
    await expect(page.getByTestId('agent-link-use')).toContainText('3 respondidas, 1 rechazadas');
    await expect(page.getByTestId('agent-not-connected')).toContainText('No conectado');
    await expect(page.getByTestId('agent-other-connections')).toContainText('Sin límite por sitio');
    await page.screenshot({ path: info.outputPath(`${name}-page.png`), fullPage: true });

    expect(await page.getByTestId('agent-company-grid-scroll').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    // Direct switches: off at once, on after a question.
    for (const id of ['grid-all-OLP', 'grid-erp-OLP']) {
      await tap(page, id);
      await expect(page.getByTestId(id)).not.toBeChecked();
      await expect(page.getByTestId('grid-erp-OLP')).not.toBeChecked();
      if (id === 'grid-all-OLP') await expect(page.getByTestId('grid-erp-OLP')).toBeDisabled(); // The rule of the company is wider.
      await page.screenshot({ path: info.outputPath(`${name}-${id}.png`), fullPage: true });
      await tap(page, id);
      await page.getByTestId('agent-restore-confirm').click();
      await expect(page.getByTestId(id)).toBeChecked();
    }
    await expect(page.getByTestId('agent-rule')).toHaveCount(0);

    await page.getByTestId('agent-rule-new').click();
    await page.getByTestId('agent-rule-reason').fill('Cierre mensual');
    await expect(page.getByTestId('agent-rule-preview')).toContainText('Bloqueado para todas las personas');
    await page.screenshot({ path: info.outputPath(`${name}-dialog.png`) });
    await page.getByTestId('agent-rule-save').click();
    await expect(page.getByTestId('agent-rule')).toHaveCount(1);
    expect(saved[0]).toMatchObject({ effect: 'deny', person: '*', target_kind: 'all' });
    await expect(page.getByTestId('agent-rule').getByTestId('change-author')).toContainText('Admin Completo');
    await expect(page.getByTestId('agent-change').first()).toContainText('Ahora: Bloqueado para todas las personas');

    await page.getByLabel('Correo de la persona').fill(OWNER);
    await page.getByTestId('agent-test-run').click();
    await expect(page.getByTestId('agent-test-result')).toContainText('Bloqueado');
    await expect(page.getByTestId('agent-test-result')).toContainText('regla 1');
    await page.screenshot({ path: info.outputPath(`${name}-rule.png`), fullPage: true });
    // Nothing is wider than the screen.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

    await page.getByRole('button', { name: 'Retirar la regla 1' }).click();
    await page.getByTestId('agent-rule-remove-confirm').click();
    await expect(page.getByTestId('agent-rule')).toHaveCount(0);
  });
}

test('agent controls: the assignable permission only looks', async ({ page, context, baseURL }) => {
  test.skip(!SECRET || Boolean(process.env.E2E_REMOTE), 'needs the local session secret');
  await signIn(context, baseURL!);
  await simulate(page, false);
  await page.goto('/process/chat/controls');
  await expect(page.getByTestId('agent-controls-role')).toContainText('Usted puede ver los controles');
  await expect(page.getByTestId('grid-erp-OLP')).toHaveText('Activo');
  await expect(page.locator('[data-testid^="switch-"]')).toHaveCount(0);
  await expect(page.getByTestId('agent-enabled')).toBeDisabled();
  await expect(page.getByTestId('agent-rule-new')).toHaveCount(0);
  await expect(page.getByTestId('agent-other-connections')).toHaveCount(0);
  await expect(page.getByTestId('agent-memory-loan-end')).toHaveCount(0);
  await expect(page.getByTestId('agent-link-end')).toHaveCount(0);
});
