import { expect, test, type Page } from '@playwright/test';
import { CAPTURAS, REMOTO, SECRET, USUARIO, sesion } from '../chat/chat-simulado';
import { hideDevOverlay } from '../fixtures/phone-layout';

/**
 * Home page on phones (2026-12-28): pending work, most used accesses, every module and search.
 * Signed session and simulated API: no database.
 */
const company = [{ id_subprocess_user_company: 1, companyUser: { id_company_user: 1, company: { id_company: 3, company: 'Nativa Pharma' } } }];
type Access = [name: string, url?: string];
const group = (id_process: number, process: string, accesses: Access[]) => ({
  id_process,
  process,
  subprocesses: accesses.map(([subprocess, subprocess_url], i) => ({ id_subprocess: id_process * 100 + i, subprocess, subprocess_url, subprocessUserCompanies: company })),
});
const NAMES = ['Administrativos', 'Almacén', 'Auditoría', 'Calidad', 'Compras', 'Comunicación', 'Correspondencia', 'Costos', 'Formación', 'Gestión documental', 'Gestión humana', 'Mantenimiento', 'Mis tableros', 'Producción', 'Registros sanitarios', 'Solicitudes', 'Soporte', 'Tesorería', 'Transporte', 'Ventas'];
const MANY = NAMES.map((name, i) => {
  const id = i + 1;
  if (name === 'Compras') return group(id, name, [['Órdenes de compra', '/process/custom-views'], ['Proveedores', '/process/custom-views']]);
  if (name === 'Mantenimiento') return group(id, name, [['Órdenes de trabajo', '/process/custom-views'], ['Equipos', '/process/custom-views']]);
  if (name === 'Comunicación') return group(id, name, [['Chat', '/process/chat'], ['Proyectos', '/process/proyectos']]);
  if (name === 'Soporte') return group(id, name, [['Crear un caso'], ['Mis casos', '/process/custom-views']]);
  if (name === 'Solicitudes') return group(id, name, [['Mis solicitudes', '/process/custom-views'], ['Administración de flujos de trabajo de todas las compañías', '/process/custom-views']]);
  return group(id, name, [[`Inventario de ${name.toLowerCase()}`, '/process/custom-views'], [`Reporte de ${name.toLowerCase()}`, '/process/custom-views']]);
}).reverse(); // The page sorts them.
const FEW = [
  group(1, 'Solicitudes', [['Mis solicitudes', '/process/custom-views'], ['Nueva solicitud', '/process/custom-views']]),
  group(2, 'Soporte', [['Mis casos', '/process/custom-views'], ['Crear un caso']]),
];
const usage = (id_subprocess: number, score: number) => ({ id_subprocess, id_process: Math.floor(id_subprocess / 100), score, count: score, lastAt: Date.now() });
const USED = [usage(1600, 30), usage(500, 20), usage(600, 90), usage(2001, 9), usage(1801, 8), usage(301, 7), usage(1701, 1)];
const COURSE = { id: 1, courseId: 77, materialId: null, titulo: 'Buenas prácticas', material: null, mensaje: null, divulgadoAt: new Date().toISOString() }; // english-check-ignore: fields of the API

interface Options {
  modules?: unknown[];
  used?: unknown[];
  counts?: { authorizations: number; tasks: number } | null;
  courses?: number;
  dark?: boolean;
  palette?: string;
}

async function open(page: Page, { modules = MANY, used = USED, counts = { authorizations: 3, tasks: 5 }, courses = 1, dark = false, palette = 'gss' }: Options = {}) {
  const calls: string[] = [];
  const state = { counts };
  const theme = { colorScheme: dark ? 'dark' : 'light', themePalette: palette };
  await hideDevOverlay(page);
  await page.addInitScript((t) => {
    localStorage.setItem('theme', t.colorScheme);
    localStorage.setItem('theme-palette', t.themePalette);
  }, theme);
  const data: Record<string, unknown> = {
    '/api/auth/session': { user: { ...USUARIO, ...theme }, expires: '2099-01-01T00:00:00Z' },
    '/api/processes': modules,
    '/api/processes/usage': { available: true, entries: used },
    '/api/formacion/pendientes': { total: courses, items: courses ? [COURSE] : [] },
    '/api/chat/access': { canUseChat: true, companies: [], agents: [] },
    '/api/chat/conversations': { conversations: [] },
    '/api/correo/no-leidos': { noLeidos: 4 },
    '/api/proyectos/no-leidos': { noLeidos: 1, mensajes: 1, items: [] },
    '/api/notifications': { notifications: [], unreadCount: 0 },
  };
  await page.route('**/api/**', (r) => {
    const { pathname } = new URL(r.request().url());
    calls.push(`${r.request().method()} ${pathname}`);
    if (pathname === '/api/home/pending-counts') return state.counts ? r.fulfill({ json: state.counts }) : r.fulfill({ status: 500, json: {} });
    return pathname in data ? r.fulfill({ json: data[pathname] }) : r.fulfill({ status: 404, json: {} });
  });
  await page.goto('/process');
  return { calls, state };
}

const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const shot = async (page: Page, name: string) => {
  if (!CAPTURAS) return;
  await expect(page.getByTestId('phone-tab-bar').getByRole('link').first()).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${CAPTURAS}/${name}.png` });
};
const accesses = (page: Page, area: string) => page.getByTestId(area).getByTestId('home-access');

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  for (const dark of [true, false]) {
    test(`pending work first, then the most used and every module (${dark ? 'dark' : 'light'})`, async ({ page }) => {
      const mode = dark ? 'dark' : 'light';
      const { calls } = await open(page, { dark });
      await expect(page.getByRole('heading', { name: 'Hola, Laura' })).toBeVisible();
      await expect(page.getByTestId('home-pending-authorizations')).toContainText('3');
      await expect(page.getByTestId('home-pending-authorizations')).toHaveAttribute('href', '/process/authorization?pending=1');
      await expect(page.getByTestId('home-pending-tasks')).toContainText('5');
      await expect(page.getByTestId('home-pending-tasks')).toHaveAttribute('href', '/process/request-general/assigned-requests?type=tasks&pending=1');
      await expect(page.getByTestId('home-pending-courses')).toHaveAttribute('href', '/process/formacion?vista=estudiante&curso=77');
      // Four at most, in order of use, without the ones of the bottom bar nor the one opened once.
      await expect(accesses(page, 'home-most-used')).toHaveCount(4);
      await expect(accesses(page, 'home-most-used').first()).toContainText('Mis solicitudes');
      await expect(page.getByTestId('home-most-used')).not.toContainText('Chat');
      const groups = page.getByTestId('home-module');
      await expect(groups).toHaveCount(20);
      await expect(groups.first()).toContainText('Administrativos');
      await expect(groups.last()).toContainText('Ventas');
      await expect(accesses(page, 'home-modules')).toHaveCount(0);
      // The course has one place on this page.
      await page.waitForTimeout(3000);
      await expect(page.getByTestId('header-formacion')).toHaveCount(0);
      expect(calls.filter((c) => c === 'GET /api/home/pending-counts')).toHaveLength(1);
      expect(calls.indexOf('GET /api/home/pending-counts')).toBeGreaterThan(calls.indexOf('GET /api/processes'));
      await noSideScroll(page);
      await shot(page, `home-${mode}`);

      await groups.filter({ hasText: 'Compras' }).getByRole('button').first().click();
      await expect(accesses(page, 'home-modules')).toHaveCount(2);
      await shot(page, `home-module-${mode}`);

      // On focus it does not ask again before two minutes.
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await page.waitForTimeout(300);
      expect(calls.filter((c) => c === 'GET /api/home/pending-counts')).toHaveLength(1);
    });
  }

  test('the search goes straight to the access and counts its use', async ({ page }) => {
    const { calls } = await open(page, { dark: true });
    await page.getByRole('searchbox').fill('orden');
    await expect(accesses(page, 'home-results')).toHaveCount(2);
    await expect(page.locator('mark').first()).toHaveText('Órden');
    await expect(page.getByTestId('home-pending')).toBeHidden();
    await shot(page, 'home-search-dark');
    await page.getByRole('searchbox').fill('');
    await expect(page.getByTestId('home-pending')).toBeVisible();
    expect(calls.filter((c) => c === 'GET /api/home/pending-counts')).toHaveLength(1);
    await page.getByRole('searchbox').fill('nada de esto');
    await expect(page.getByText('Nada coincide con su búsqueda')).toBeVisible();
    await page.getByRole('searchbox').fill('orden');
    await accesses(page, 'home-results').first().click();
    await expect(page).toHaveURL(/\/process\/custom-views$/, { timeout: 60_000 });
    expect(calls).toContain('POST /api/processes/usage');
  });

  test('nothing pending', async ({ page }) => {
    await open(page, { dark: true, counts: { authorizations: 0, tasks: 0 }, courses: 0 });
    await expect(page.getByText('Nada pendiente por ahora')).toBeVisible();
    await shot(page, 'home-nothing-dark');
  });

  test('a failure says so and the modules still work', async ({ page }) => {
    const { state } = await open(page, { dark: true, counts: null, courses: 0 });
    await expect(page.getByText('No se pudo revisar lo pendiente.')).toBeVisible();
    await expect(page.getByText('Nada pendiente')).toHaveCount(0);
    await expect(page.getByTestId('home-module')).toHaveCount(20);
    await shot(page, 'home-failed-dark');
    state.counts = { authorizations: 1, tasks: 0 };
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await expect(page.getByTestId('home-pending-authorizations')).toContainText('Espera su decisión');
  });

  test('two modules: everything open, without search; and a new person has no «Lo que más usa»', async ({ page }) => {
    await open(page, { dark: true, modules: FEW, used: [], counts: { authorizations: 0, tasks: 1 }, courses: 0 });
    await expect(accesses(page, 'home-modules')).toHaveCount(4);
    await expect(page.getByRole('searchbox')).toHaveCount(0);
    await expect(page.getByTestId('home-most-used')).toHaveCount(0);
    await shot(page, 'home-two-dark');
  });

  test('a new person with many modules', async ({ page }) => {
    await open(page, { used: [], counts: { authorizations: 0, tasks: 0 }, courses: 0 });
    await expect(page.getByTestId('home-module')).toHaveCount(20);
    await expect(page.getByTestId('home-most-used')).toHaveCount(0);
    await shot(page, 'home-new-light');
  });

  test('custom theme', async ({ page }) => {
    await open(page, { dark: true, palette: 'custom:#b4532a:#5c7a29' });
    await expect(page.getByTestId('home-pending-tasks')).toBeVisible();
    await shot(page, 'home-theme-dark');
  });
});

test.describe('the pages behind the numbers', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const base = { id_company: 3, company: 'Nativa Pharma', created_at: '2026-12-20T15:00:00Z', description: 'Detalle', id_requester: 'u-2', name_requester: 'Persona Dos', assigned: 'Laura', process: 'Pagos', category: 'Finanzas' };

  test('tasks: only the open ones, without the authorizations, and they can be shown', async ({ page }) => {
    await open(page);
    const task = (id: number, subject_request: string, id_status: number, is_authorization = 0) => ({ ...base, id, id_task: id, id_request_general: id, task: subject_request, subject_request, id_status, status_req: 1, status_task: id_status === 2 ? 'Resuelto' : 'Abierto', is_authorization });
    await page.route('**/api/requests-general/request-assigned**', (r) => r.fulfill({ json: [] }));
    await page.route('**/api/requests-general/activities-assigned**', (r) => r.fulfill({ json: [task(1, 'Tarea abierta', 4), task(2, 'Tarea resuelta', 2), task(3, 'Tarea de autorizar', 4, 1)] }));
    await page.goto('/process/request-general/assigned-requests?type=tasks&pending=1');
    const list = page.getByTestId('assigned-mobile-list');
    await expect(list.getByText('Tarea abierta').first()).toBeVisible({ timeout: 60_000 });
    await expect(list.getByText('Tarea resuelta')).toHaveCount(0);
    await expect(list.getByText('Tarea de autorizar')).toHaveCount(0);
    await page.getByTestId('without-authorizations').getByRole('button', { name: 'Mostrarlas' }).click();
    await expect(list.getByText('Tarea de autorizar').first()).toBeVisible();
  });

  test('authorizations: only the pending ones', async ({ page }) => {
    await open(page);
    const row = (id: number, subject_request: string, id_status: number) => ({ ...base, id_task_request: id, id_request_general: id, id_status, resolution: null, date_resolution: null, task: 'Autorizar', type_authorization: 'Compras', subject_request, arrived_at: base.created_at, creator_request: 'Persona Dos' });
    await page.route('**/api/authorization/authorization-activities**', (r) =>
      r.fulfill({ json: r.request().url().includes('counts=1') ? { counts: { total: 2, pendientes: 1, autorizadas: 1, rechazadas: 0 } } : [row(1, 'Compra pendiente', 4), row(2, 'Compra autorizada', 2)] }) // english-check-ignore: legacy API fields
    );
    await page.goto('/process/authorization?pending=1');
    await expect(page.getByText('Compra pendiente').first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Compra autorizada')).toHaveCount(0);
  });
});

test('320 px with large text does not overflow', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page);
  await expect(page.getByTestId('home-pending-tasks')).toBeVisible();
  await page.getByTestId('home-module').filter({ hasText: 'Solicitudes' }).getByRole('button').first().click();
  await noSideScroll(page);
  await page.addStyleTag({ content: 'html { font-size: 24px !important; }' });
  await noSideScroll(page);
  await shot(page, 'home-narrow-large');
});

for (const width of [768, 1440]) {
  test(`${width} px keeps the cards and does not ask for the counts`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const { calls } = await open(page);
    await expect(page.getByRole('tab', { name: /Todos/ })).toBeVisible();
    await expect(page.getByTestId('home-phone')).toHaveCount(0);
    await expect(page.getByTestId('header-formacion')).toBeVisible();
    expect(calls).not.toContain('GET /api/home/pending-counts');
  });
}
