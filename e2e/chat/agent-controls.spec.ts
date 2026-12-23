import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { encode } from 'next-auth/jwt';
import contract from '../../lib/agent-controls/__tests__/contract.json';
import { evaluate, type Catalog, type ControlRule } from '../../lib/agent-controls/engine';

/** «Controles del agente» with a signed session and a simulated API: desktop and phone, no database. */

const SECRET = process.env.NEXTAUTH_SECRET;
const ADMIN = { email: 'admin@example.com', name: 'Admin', id: 'u-admin', role: 'admin' };
const catalog = contract.catalog as Catalog;
const OWNER = catalog.rules.find((r) => r.effect === 'confirm')!.persons[0];

async function signIn(context: BrowserContext, baseURL: string) {
  const token = await encode({ secret: SECRET!, token: { email: ADMIN.email, name: ADMIN.name, sub: ADMIN.id, kronosUserId: ADMIN.id, role: ADMIN.role } });
  await context.addCookies([{ name: 'next-auth.session-token', value: token, domain: new URL(baseURL).hostname, path: '/', httpOnly: true, sameSite: 'Lax' }]);
}

async function simulate(page: Page) {
  let rules: Array<ControlRule & { reason: string; created_by: string; created_at: string }> = [];
  let revision = 1;
  const saved: Array<Record<string, unknown>> = [];
  const now = new Date().toISOString();
  await page.route('**/api/auth/session', (r) => r.fulfill({ json: { user: ADMIN, expires: '2099-01-01T00:00:00Z' } }));
  await page.route('**/api/chat/controls**', async (r) => {
    if (r.request().method() === 'GET') {
      if (!new URL(r.request().url()).searchParams.get('agent')) return r.fulfill({ json: { agents: [{ code: 'demo', name: 'Agente demo', enabled: true }] } });
      const agent = {
        code: 'demo', name: 'Agente demo', revision, enabled: true, turnsPerDay: 100, deciderEnabled: true, updatedBy: ADMIN.email, updatedAt: now, catalog,
        usage: { turns: 12, stopped: false, account: 0.4 }, appliedRevision: revision, appliedAt: now, lastSeenAt: new Date().toISOString(),
      };
      const history = saved.map((after, i) => ({ id: i, revision: i + 2, action: 'rule-added', before: null, after, changed_by: ADMIN.email, changed_at: now }));
      const blocks = [{ day: '2026-12-23', person: OWNER, tool: catalog.tools[0].name, company: 'none', rule_name: 'default-deny', attempts: 2, last_at: now }];
      return r.fulfill({ json: { agent, rules, history, blocks, people: [{ email: OWNER, name: 'Owner' }] } });
    }
    const body = r.request().postDataJSON();
    if (body.action === 'test') return r.fulfill({ json: { answer: evaluate(catalog, rules, body), enabled: true } });
    if (body.action === 'disable') rules = rules.filter((x) => x.id !== body.id);
    if (body.action === 'rule') {
      if (body.rule.effect === 'allow' && !body.confirmed) return r.fulfill({ status: 409, json: { error: 'x', needsConfirmation: true } });
      saved.push(body.rule);
      rules = [...rules, { ...body.rule, id: rules.length + 1, created_by: ADMIN.email, created_at: now }];
    }
    revision += 1;
    return r.fulfill({ json: { ok: true, revision } });
  });
  return saved;
}

for (const [name, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`agent controls: add, test and remove a rule (${name})`, async ({ page, context, baseURL }, info) => {
    test.skip(!SECRET || Boolean(process.env.E2E_REMOTE), 'needs the local session secret');
    await page.setViewportSize(viewport);
    await signIn(context, baseURL!);
    const saved = await simulate(page);
    await page.goto('/process/chat/controls');
    await expect(page.getByTestId('agent-applied')).toHaveText('Versión 1 aplicada');
    await expect(page.getByTestId('agent-base-policy')).toContainText(catalog.groups[0].label);
    await page.screenshot({ path: info.outputPath(`${name}-page.png`), fullPage: true });

    await page.getByTestId('agent-rule-new').click();
    await page.getByTestId('agent-rule-reason').fill('Cierre mensual');
    await expect(page.getByTestId('agent-rule-preview')).toContainText('Bloqueado para todas las personas');
    await page.screenshot({ path: info.outputPath(`${name}-dialog.png`) });
    await page.getByTestId('agent-rule-save').click();
    await expect(page.getByTestId('agent-rule')).toHaveCount(1);
    expect(saved[0]).toMatchObject({ effect: 'deny', person: '*', target_kind: 'all' });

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
