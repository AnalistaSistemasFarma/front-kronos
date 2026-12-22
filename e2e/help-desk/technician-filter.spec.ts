import { encode } from 'next-auth/jwt';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * Tickets board · filter dropdowns must never freeze the page (2026-12-22).
 *
 * Mantine 8.3.6 keeps the side of a visible Combobox dropdown in a ref
 * (`preventPositionChangeWhenVisible`). It marks the dropdown as visible 4 ms after opening it.
 * When a scroll changes the side in that same instant, the side and the ref swap
 * top/bottom forever inside microtasks and the tab hangs. The board filters turn that
 * option off. This spec forces that exact order: the scroll runs right after the 4 ms timer.
 *
 * Signed session and mocked APIs: no database.
 */
const SECRET = process.env.NEXTAUTH_SECRET;
const USER = { email: 'operator@example.com', name: 'Operator Demo', id: 'u-operator', role: 'user' };
const TECHNICIANS = Array.from({ length: 11 }, (_, i) => ({
  id_subprocess_user_company: 3000 + i,
  subprocess: 'Tickets',
  id_company_user: i + 1,
  name: `Technician ${String.fromCharCode(65 + i)}`,
}));
const CASES = Array.from({ length: 60 }, (_, i) => ({
  id_case: i + 1,
  case_type: 'Incidente',
  creation_date: '2026-12-21T10:00:00.000Z',
  end_date: null,
  description: 'Demo',
  priority: 'Media',
  subject_case: `Case ${i + 1}`,
  email: null,
  status: 'Abierto',
  nombreTecnico: TECHNICIANS[i % TECHNICIANS.length].name, // english-check-ignore: legacy field of the help desk tickets API
  company: 'Company A',
  id_company: 1,
}));
const COMPANIES = Array.from({ length: 8 }, (_, i) => ({ id_company: i + 1, company: `Company ${String.fromCharCode(65 + i)}` }));

async function signIn(context: BrowserContext, baseURL: string) {
  const token = await encode({
    secret: SECRET!,
    token: { email: USER.email, name: USER.name, sub: USER.id, kronosUserId: USER.id, role: USER.role },
  });
  await context.addCookies([
    { name: 'next-auth.session-token', value: token, domain: new URL(baseURL).hostname, path: '/', httpOnly: true, sameSite: 'Lax' },
  ]);
}

async function mockBoard(page: Page) {
  await page.route('**/api/**', (r) => r.fulfill({ json: [] }));
  await page.route('**/api/auth/session', (r) => r.fulfill({ json: { user: USER, expires: '2099-01-01T00:00:00Z' } }));
  await page.route('**/api/help-desk/role', (r) =>
    r.fulfill({ json: { hasModuleAccess: true, isOperator: true, isRequester: false } })
  );
  await page.route('**/api/help-desk/technical', (r) => r.fulfill({ json: TECHNICIANS }));
  await page.route('**/api/help-desk/view_cases_dashboard', (r) => r.fulfill({ json: { timeSeriesData: [] } }));
  await page.route('**/api/requests-general/consult-request', (r) => r.fulfill({ json: { companies: COMPANIES } }));
  await page.route('**/api/help-desk/tickets?**', (r) => {
    const technician = new URL(r.request().url()).searchParams.get('technician');
    const name = TECHNICIANS.find((t) => String(t.id_subprocess_user_company) === technician)?.name;
    return r.fulfill({ json: CASES.filter((c) => !name || c.nombreTecnico === name) });
  });
}

/**
 * While `armed`, the 4 ms "dropdown is visible" timer is followed by a scroll that changes the
 * side with room for the dropdown. A guard breaks an endless microtask chain, so the
 * test fails with a message instead of hanging the browser.
 */
async function installRace(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __race: { armed: number; loops: number } };
    w.__race = { armed: 0, loops: 0 };
    const originalSetTimeout = window.setTimeout.bind(window);
    window.setTimeout = ((handler: TimerHandler, delay?: number, ...args: unknown[]) =>
      originalSetTimeout(
        delay === 4 && typeof handler === 'function'
          ? () => {
              handler();
              if (w.__race.armed) {
                window.scrollBy({ top: w.__race.armed, behavior: 'instant' });
                w.__race.armed = 0;
                window.dispatchEvent(new Event('scroll'));
              }
            }
          : handler,
        delay,
        ...args
      )) as typeof window.setTimeout;

    let chain = 0;
    let watching = false;
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      chain = 0;
      watching = false;
    };
    const originalThen = Promise.prototype.then;
    Promise.prototype.then = function (this: Promise<unknown>, ...args: unknown[]) {
      if (!watching) {
        watching = true;
        channel.port2.postMessage(0);
      }
      chain += 1;
      if (chain > 20_000) {
        chain = 0;
        w.__race.loops += 1;
        throw new Error('endless microtask chain');
      }
      return (originalThen as (...a: unknown[]) => Promise<unknown>).apply(this, args);
    } as typeof Promise.prototype.then;
  });
}

const loops = (page: Page) => page.evaluate(() => (window as unknown as { __race: { loops: number } }).__race.loops);

test.describe('Tickets board · filter dropdowns', () => {
  test.skip(!SECRET, 'needs NEXTAUTH_SECRET');
  test.use({ serviceWorkers: 'block', viewport: { width: 1440, height: 800 } });

  for (const { label, option } of [
    { label: 'Técnico asignado', option: 'Technician C' },
    { label: 'Empresa', option: 'Company C' },
  ]) {
    test(`"${label}": a scroll while the dropdown opens does not freeze the page`, async ({ page, context, baseURL }) => {
      await signIn(context, baseURL!);
      await installRace(page);
      await mockBoard(page);
      await page.goto('/process/help-desk/create-ticket');
      await page.getByRole('button', { name: 'Mostrar filtros' }).click();
      const filter = page.getByRole('textbox', { name: label });
      await expect(filter).toBeEnabled();
      await page.waitForTimeout(300);

      // The field starts near the bottom edge: no room below, so the dropdown opens above it.
      // The scroll then gives it room below.
      await filter.evaluate((el) => {
        window.scrollBy({ top: el.getBoundingClientRect().bottom - (window.innerHeight - 150), behavior: 'instant' });
      });
      await page.waitForTimeout(100);
      await page.evaluate(() => {
        (window as unknown as { __race: { armed: number } }).__race.armed = 200;
      });
      await filter.evaluate((el: HTMLElement) => {
        el.focus({ preventScroll: true });
        el.click();
      });
      await page.waitForTimeout(400);
      expect(await loops(page), 'endless reposition loops').toBe(0);

      await page.getByRole('option', { name: option }).click();
      await expect(filter).toHaveValue(option);
      expect(await loops(page), 'endless reposition loops').toBe(0);
    });
  }

  test('selecting a technician filters the list and clearing it restores the list', async ({ page, context, baseURL }) => {
    await signIn(context, baseURL!);
    await mockBoard(page);
    await page.goto('/process/help-desk/create-ticket');
    await page.getByRole('button', { name: 'Mostrar filtros' }).click();
    const filter = page.getByRole('textbox', { name: 'Técnico asignado' });
    await filter.click();
    await page.getByRole('option', { name: 'Technician K' }).click();
    await expect(page.getByText('5 casos', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Limpiar todo' }).click();
    await expect(page.getByText('60 casos', { exact: true })).toBeVisible();
    await expect(filter).toHaveValue('');
  });
});
