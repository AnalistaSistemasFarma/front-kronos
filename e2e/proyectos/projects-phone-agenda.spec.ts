import { expect, test, type Page } from '@playwright/test';
import { CAPTURAS, REMOTO, SECRET, USUARIO, sesion } from '../chat/chat-simulado';

/**
 * Projects panel on phones (2026-12-25): agenda by planned end, «Opciones», filter sheet, closed and
 * archived projects at the end. Signed session and simulated API, like the other project tests.
 */
const bogotaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
const day = (offset: number) => new Date(Date.parse(`${bogotaToday}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
const COMPANIES = [
  { idCompany: 3, companyName: 'Nativa Pharma' },
  { idCompany: 4, companyName: 'Andina Salud' },
];
const LEAD = { id: 'u-lead', name: 'Persona de Prueba', avatarUrl: null };
const AGENT = { idAgent: 7, code: 'horus', displayName: 'Orus', handle: 'horus_gss_bot', avatarUrl: null, avatarVersion: null };

type Options = { end?: number | null; health?: string; status?: string; progress?: number; priority?: string | null; suggested?: boolean; closedOn?: number; muted?: boolean; company?: number; canEdit?: boolean };

function project(idProject: number, name: string, o: Options = {}) {
  const status = o.status ?? 'in_progress';
  const closed = status === 'finished' || status === 'cancelled';
  return {
    idProject,
    name,
    description: null,
    company: COMPANIES[o.company ?? 0],
    profile: { key: 'x', label: 'Sin conectores' },
    myRole: 'owner',
    archived: false,
    agents: [AGENT],
    memberCount: 2,
    conversationCount: 1,
    linkCount: 0,
    fileCount: 0,
    taskCount: 0,
    updatedAt: `${day(-1)}T15:00:00Z`,
    muted: o.muted ?? false,
    canEditSchedule: o.canEdit ?? true,
    owner: LEAD,
    responsibles: [LEAD],
    schedule: {
      startDate: day(-90),
      plannedEndDate: day(o.end ?? 30),
      plannedEndMissing: o.end === null,
      actualEndDate: closed ? day(o.closedOn ?? -40) : null,
      status,
      progress: status === 'finished' ? 100 : o.progress ?? 40,
      computedProgress: null,
      progressOverride: o.progress ?? 40,
      health: closed ? 'closed' : o.health ?? 'on_track',
      datesSuggested: o.suggested ?? false,
      today: bogotaToday,
      priority: o.priority ?? null,
    },
  };
}

const FEW = [
  project(1, 'Lanzamiento línea dermocosmética', { end: -12, health: 'delayed', priority: 'critical', progress: 55 }),
  project(2, 'Renovación de registros sanitarios', { end: -4, health: 'delayed', company: 1, progress: 80 }),
  project(3, 'Portal de proveedores', { end: 14, health: 'at_risk' }),
  project(4, 'Auditoría de calidad', { end: 28, company: 1, progress: 20 }),
  project(5, 'Capacitación en buenas prácticas', { end: 35, muted: true, progress: 60, suggested: true }),
  project(6, 'Migración del archivo documental', { end: 64, status: 'on_hold', company: 1 }),
  project(7, 'Mejora continua', { end: null, health: 'delayed' }),
  project(8, 'Traslado de bodega', { end: -50, status: 'finished', closedOn: 0 }),
  project(9, 'Tablero anterior', { end: -80, status: 'cancelled', closedOn: -70 }),
];
const LONG = 'Estandarización-interempresarial-de-procedimientos-electroencefalográficos y validación documental de los equipos';
const MANY = [
  ...Array.from({ length: 16 }, (_, i) => project(100 + i, i === 3 ? LONG : `Proyecto vencido número ${i + 1}`, { end: -3 * (i + 1), health: 'delayed', company: i % 2 })),
  ...Array.from({ length: 19 }, (_, i) => project(200 + i, `Proyecto vigente número ${i + 1}`, { end: 6 * (i + 1), health: i % 4 === 0 ? 'at_risk' : 'on_track', company: i % 2 })),
];
const ARCHIVED = [{ ...project(50, 'Portal antiguo', { end: -200, health: 'delayed' }), archived: true }];

const UNREAD = [
  { idProject: 1, idConversation: 28, noLeidos: 1 },
  { idProject: 1, idConversation: 29, noLeidos: 2 },
  { idProject: 3, idConversation: 30, noLeidos: 1 },
];
/** An assistant that works now in a project. */
const working = (idProject: number) => ({
  idConversation: idProject * 10,
  idProject,
  projectName: 'x',
  conversationTitle: 'x',
  agent: AGENT,
  state: 'tool',
  label: null,
  tasks: [],
  updatedAt: new Date().toISOString(),
});

async function open(page: Page, projects: ReturnType<typeof project>[], { dark = false, query = '', archivedFails = false, palette = 'gss', unread = UNREAD, unreadTotal = null as number | null } = {}) {
  let unreadNow = { noLeidos: unreadTotal ?? unread.length, mensajes: 9, items: unread };
  const requests: string[] = [];
  const theme = { colorScheme: dark ? 'dark' : 'light', themePalette: palette };
  await page.addInitScript((t) => {
    localStorage.setItem('theme', t.colorScheme);
    localStorage.setItem('theme-palette', t.themePalette);
  }, theme);
  await page.route('**/api/auth/session', (r) => r.fulfill({ json: { user: { ...USUARIO, ...theme }, expires: '2099-01-01T00:00:00Z' } }));
  await page.route('**/api/chat/access', (r) => r.fulfill({ json: { canUseChat: true, companies: COMPANIES, agents: [] } }));
  await page.route('**/api/chat/conversations', (r) => r.fulfill({ json: { conversations: [] } }));
  await page.route('**/api/chat/pulse**', (r) => r.fulfill({ status: 403, json: {} }));
  await page.route('**/api/correo/no-leidos', (r) => r.fulfill({ json: { noLeidos: 4 } }));
  await page.route('**/api/meetings/recent', (r) => r.fulfill({ json: { enabled: true, meetings: [] } }));
  await page.route('**/api/proyectos/permisos-agentes', (r) => r.fulfill({ json: { catalogAdmin: true } }));
  await page.route('**/api/proyectos/configuracion', (r) => r.fulfill({ json: { companies: COMPANIES } }));
  await page.route(/\/api\/proyectos\/no-leidos/, (r) => {
    if (r.request().method() === 'POST') {
      requests.push('read-all');
      unreadNow = { noLeidos: 0, mensajes: 0, items: [] };
      return r.fulfill({ json: { ok: true } });
    }
    return r.fulfill({ json: unreadNow });
  });
  await page.route(/\/api\/proyectos(\?|$)/, (r) => {
    const archived = r.request().url().includes('archivados=1');
    requests.push(archived ? 'archived' : 'active');
    if (archived && archivedFails) return r.fulfill({ status: 500, json: { error: 'x' } });
    return r.fulfill({ json: { companies: COMPANIES, designables: {}, profiles: [], projects: archived ? ARCHIVED : projects } });
  });
  await page.goto(`/process/proyectos${query}`);
  await page.addStyleTag({ content: 'nextjs-portal { display: none; }' });
  await expect(page.getByTestId('projects-options').or(page.getByTestId('portafolio-vista')).first()).toBeVisible();
  return requests;
}

const shot = async (page: Page, name: string, fullPage = false) => {
  await page.waitForTimeout(400);
  if (!CAPTURAS) return;
  // The tabs of the bottom bar arrive after the page.
  if (!/^(wide|project)/.test(name)) await expect(page.getByTestId('phone-tab-bar').getByTestId('header-proyectos')).toBeVisible();
  await page.screenshot({ path: `${CAPTURAS}/${name}.png`, fullPage });
};
const rows = (page: Page) => page.getByTestId('proyecto-tarjeta');
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  for (const dark of [true, false]) {
    test(`agenda order and options (${dark ? 'dark' : 'light'})`, async ({ page }) => {
      const mode = dark ? 'dark' : 'light';
      const requests = await open(page, FEW, { dark });
      const names = await rows(page).locator('span[class*=name]').allTextContents();
      expect(names.map((name) => name.trim())).toEqual([1, 2, 3, 4, 5, 6, 7].map((id) => FEW[id - 1].name));
      await expect(rows(page).nth(0)).toContainText('12 días de atraso');
      await expect(rows(page).nth(0).getByRole('img', { name: 'Prioridad crítica' })).toBeVisible();
      await expect(rows(page).nth(0)).toContainText('2 conversaciones con mensajes nuevos');
      await expect(rows(page).nth(4)).toContainText('Fecha sugerida');
      // Without an end date: its own group, no date and no invented delay.
      const noDate = page.getByTestId('agenda-no-date');
      await expect(noDate).toContainText('Mejora continua');
      await expect(noDate).not.toContainText('atraso');
      const box = async (id: string) => (await page.getByTestId(id).first().boundingBox())!.y;
      expect(await box('agenda-overdue')).toBeLessThan(await box('agenda-today'));
      expect(await box('agenda-today')).toBeLessThan(await box('agenda-month'));
      expect(requests).not.toContain('archived');
      await noSideScroll(page);
      await shot(page, `few-${mode}`);

      await page.getByTestId('agenda-closed').getByRole('button').click();
      await expect(page.getByTestId('agenda-closed')).toContainText('Cancelado');
      await page.getByTestId('agenda-archived').getByRole('button').click();
      await expect(page.getByTestId('agenda-archived')).toContainText('Portal antiguo');
      expect(requests).toContain('archived');
      await expect(page.getByTestId('agenda-archived')).not.toContainText('atraso');
      await expect(page).toHaveURL(/scope=archived/);
      await shot(page, `few-${mode}-full`, true);

      await page.evaluate(() => window.scrollTo(0, 0));
      await page.getByTestId('projects-options').click();
      for (const name of ['Marcar todo como leído', 'Filtrar y ordenar', 'Ver línea de tiempo', 'Descargar en PDF', 'Descargar en Excel', 'Repositorios', 'Configuración']) {
        await expect(page.getByRole('menuitem', { name })).toBeVisible();
      }
      await shot(page, `options-${mode}`);
      await page.getByRole('menuitem', { name: 'Filtrar y ordenar' }).click();
      const sheet = page.getByRole('dialog', { name: 'Filtrar y ordenar' });
      await expect(sheet).toBeVisible();
      await sheet.getByRole('button', { name: 'Atrasado' }).click();
      await shot(page, `filters-${mode}`);
      await sheet.getByRole('button', { name: 'Ver 3 proyectos' }).click();
      await expect(page.getByTestId('projects-options')).toHaveAccessibleName('Opciones, 1 filtro activo');
      await expect(page).toHaveURL(/health=delayed/);
      await shot(page, `filtered-${mode}`);
      await page.getByTestId('projects-active-filters').getByRole('button', { name: 'Quitar' }).click();
      await expect(page.getByTestId('projects-active-filters')).toHaveCount(0);
    });
  }

  test('many overdue projects: five first, all on demand, and the choice is remembered', async ({ page }) => {
    await open(page, MANY, { dark: true });
    const overdue = page.getByTestId('agenda-overdue');
    await expect(overdue.getByTestId('proyecto-tarjeta')).toHaveCount(5);
    await expect(overdue.getByTestId('proyecto-tarjeta').first()).toContainText('48 días de atraso');
    await shot(page, 'many-dark');
    await overdue.getByRole('button', { name: 'Ver los 16' }).click();
    await expect(overdue.getByTestId('proyecto-tarjeta')).toHaveCount(16);
    await page.reload();
    await expect(overdue.getByTestId('proyecto-tarjeta')).toHaveCount(16);
    await overdue.getByRole('button', { name: /Fecha vencida/ }).click();
    await page.reload();
    await expect(overdue.getByRole('button', { name: /Fecha vencida/ })).toHaveAttribute('aria-expanded', 'false');
    await expect(overdue.getByTestId('proyecto-tarjeta')).toHaveCount(0);
    await shot(page, 'many-collapsed-dark');
  });

  test('collapsed groups say what is new and who works, and the sum is the number of the tab', async ({ page }) => {
    const projects = [...MANY, FEW[7]].map((p) => ([110, 100, 8].includes(p.idProject) ? { ...p, trabajando: [working(p.idProject)] } : p));
    // 115 is among the first five overdue; 100 and 101 are behind «Ver los 16»; 8 is finished.
    const unread = [115, 100, 100, 101, 8, 200].map((idProject, i) => ({ idProject, idConversation: 500 + i, noLeidos: 7 }));
    const requests = await open(page, projects, { dark: true, unread });
    const tab = page.getByTestId('phone-tab-bar').getByTestId('header-proyectos');
    await expect(tab).toContainText('6');
    const overdue = page.getByTestId('agenda-overdue');
    const more = overdue.getByRole('button', { name: /Ver los 16/ });
    await expect(more).toContainText('3 conversaciones con mensajes nuevos');
    await expect(more.getByTestId('agenda-working')).toBeVisible();
    await shot(page, 'signals-more-dark');
    const title = overdue.getByRole('button', { name: /Fecha vencida/ });
    await expect(title).not.toContainText('mensajes nuevos');
    await title.click();
    await expect(title).toContainText('4 conversaciones con mensajes nuevos');
    await expect(title.getByTestId('agenda-working')).toBeVisible();
    const closed = page.getByTestId('agenda-closed');
    await expect(closed).toContainText('1 conversación con mensajes nuevos');
    await expect(closed.getByTestId('agenda-working')).toBeVisible();
    await shot(page, 'signals-collapsed-dark');

    await page.getByTestId('projects-options').click();
    await page.getByRole('menuitem', { name: 'Marcar todo como leído' }).click();
    await expect(title).not.toContainText('mensajes nuevos');
    expect(requests).toContain('read-all');
    await expect(tab).not.toContainText('6');
    await page.getByTestId('projects-options').click();
    await expect(page.getByRole('menuitem', { name: 'Filtrar y ordenar' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Marcar todo como leído' })).toHaveCount(0);
  });

  test('an incomplete detail never contradicts the tab', async ({ page }) => {
    await open(page, FEW, { unreadTotal: 34 });
    await expect(page.getByTestId('agenda-more-unread')).toHaveText('Hay 31 conversaciones más con mensajes nuevos');
    await expect(rows(page).first()).toContainText('2+');
    await shot(page, 'unread-partial-light');
  });

  test('another order shows a flat list, and links keep working', async ({ page }) => {
    await open(page, FEW, { query: '?sort=name' });
    await expect(page.getByTestId('projects-agenda')).toHaveAttribute('data-order', 'flat');
    await expect(rows(page).first()).toContainText('Auditoría de calidad');
    await expect(page.getByTestId('agenda-today')).toHaveCount(0);
    await shot(page, 'flat-light');
    await page.getByTestId('projects-options').click();
    await page.getByRole('menuitem', { name: 'Filtrar y ordenar' }).click();
    await page.getByRole('group', { name: 'Ordenar por' }).getByRole('button', { name: 'Prioridad' }).click();
    await expect(page).toHaveURL(/sort=priority/);
    await page.reload();
    await expect(page.getByTestId('projects-agenda')).toHaveAttribute('data-order', 'flat');
    await expect(rows(page).first()).toContainText('Lanzamiento');
    await page.getByTestId('projects-options').click();
    await page.getByRole('menuitem', { name: 'Filtrar y ordenar' }).click();
    await page.getByRole('group', { name: 'Ordenar por' }).getByRole('button', { name: 'Fecha de fin' }).click();
    await expect(page).not.toHaveURL(/sort=/);
    await expect(page.getByTestId('projects-agenda')).toHaveAttribute('data-order', 'date');
  });

  test('the search covers finished and archived projects', async ({ page }) => {
    await open(page, FEW);
    const search = page.getByRole('searchbox');
    await search.fill('tablero');
    await expect(page.getByTestId('agenda-closed')).toContainText('Tablero anterior');
    await search.fill('portal');
    await expect(rows(page)).toHaveCount(2);
    await expect(page.getByTestId('agenda-archived')).toContainText('Portal antiguo');
    await shot(page, 'search-light');
  });

  test('when the archived projects fail, the search says so', async ({ page }) => {
    await open(page, FEW, { archivedFails: true });
    await page.getByRole('searchbox').fill('portal');
    await expect(page.getByText('La búsqueda no incluye los archivados')).toBeVisible();
  });

  test('no projects', async ({ page }) => {
    await open(page, [], { dark: true });
    await expect(page.getByText('Todavía no tiene proyectos')).toBeVisible();
    await expect(page.getByTestId('agenda-archived')).toBeVisible();
    await shot(page, 'empty-dark');
  });

  test('timeline from the options and back', async ({ page }) => {
    await open(page, FEW, { dark: true });
    await page.getByTestId('projects-options').click();
    await page.getByRole('menuitem', { name: 'Ver línea de tiempo' }).click();
    await expect(page.getByTestId('portafolio-marco')).toBeVisible();
    await noSideScroll(page);
    await shot(page, 'timeline-dark');
    await page.getByTestId('projects-options').click();
    await page.getByRole('menuitem', { name: 'Ver agenda' }).click();
    await expect(page.getByTestId('projects-agenda')).toBeVisible();
  });

  test('inside a project: last activity and the priority menu', async ({ page }) => {
    await open(page, FEW);
    const detail = {
      ...FEW[0],
      instructions: null,
      createdAt: `${day(-90)}T15:00:00Z`,
      capabilities: { write: true, contribute: true, removeAny: true, edit: true, manageAgents: true, manageMembers: true, archive: true, leave: false },
      agents: [{ ...AGENT, disponible: true, puedoEscribir: true, canMention: true, motivo: null }], // english-check-ignore: legacy API fields
      members: [{ ...LEAD, email: 'persona@example.com', role: 'owner' }],
      files: [],
      folders: [],
      conversations: [
        { id: 28, title: 'Inicio', createdAt: `${day(-80)}T15:00:00Z`, lastMessageAt: `${bogotaToday}T05:05:00Z`, agent: AGENT, createdBy: LEAD, soloLectura: null, agentStatus: null }, // english-check-ignore: legacy API fields
        { id: 40, title: 'Compras', createdAt: `${day(-80)}T15:00:00Z`, lastMessageAt: `${day(-3)}T15:00:00Z`, agent: AGENT, createdBy: LEAD, soloLectura: null, agentStatus: null }, // english-check-ignore: legacy API fields
      ],
      links: { emails: [], requests: [] },
      teamCount: 0,
    };
    await page.route(/\/api\/proyectos\/1(\?|$)/, (r) => r.fulfill({ json: { project: detail } }));
    const schedule = { cronograma: { hoy: bogotaToday, tasks: [], requests: [], members: [], capabilities: { crear: true, vincular: true, fijarFecha: true }, proposals: [], avisos: [] } }; // english-check-ignore: legacy API fields
    await page.route(/\/api\/proyectos\/1\/cronograma/, (r) => r.fulfill({ json: schedule }));
    const saved: unknown[] = [];
    await page.route(/\/api\/proyectos\/1\/schedule/, (r) => {
      saved.push(r.request().postDataJSON());
      return r.fulfill({ json: { schedule: { ...detail.schedule, priority: 'high' } } });
    });
    await page.goto('/process/proyectos/1?seccion=detalles');
    // The last message is newer than the project update.
    await expect(page.getByTestId('project-last-activity')).toContainText('12:05');
    await page.goto('/process/proyectos/1');
    const conversations = page.getByTestId('proyecto-conversacion');
    await expect(conversations.filter({ hasText: 'Inicio' }).getByTestId('conversation-unread')).toHaveText('1 nuevo');
    await expect(conversations.filter({ hasText: 'Compras' }).getByTestId('conversation-unread')).toHaveCount(0);
    await shot(page, 'project-unread-light');
    // The desktop stays as it was: no badge and no request for the detail.
    let asked = 0;
    page.on('request', (r) => {
      if (r.url().includes('/api/proyectos/no-leidos?detalle=1')) asked++;
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await expect(conversations.filter({ hasText: 'Inicio' })).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(page.getByTestId('conversation-unread')).toHaveCount(0);
    expect(asked).toBe(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/process/proyectos/1?seccion=cronograma');
    await page.getByTestId('proyecto-prioridad-menu').first().click();
    await shot(page, 'project-priority-light');
    await page.getByTestId('proyecto-prioridad-high').click();
    await expect.poll(() => saved).toEqual([{ priority: 'high' }]);
  });

  test('coming back from a project keeps the position', async ({ page }) => {
    await open(page, MANY);
    const target = rows(page).filter({ hasText: 'Proyecto vigente número 12' });
    await target.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => window.scrollY);
    expect(before).toBeGreaterThan(100);
    await target.click();
    await expect(page).toHaveURL(/\/process\/proyectos\/211/);
    await page.goBack();
    await expect(target).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 80);
  });
});

for (const width of [320, 390]) {
  test(`${width} px: suggested dates stay quiet and the sheet footer covers the fields`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    const suggested = FEW.map((p) => ({
      ...p,
      company: { idCompany: 5, companyName: 'Laboratorios Farmacéuticos de la Sabana Internacional' },
      schedule: { ...p.schedule, datesSuggested: true },
    }));
    await open(page, suggested, { dark: true });
    await expect(rows(page).first()).toContainText('Fecha sugerida');
    await noSideScroll(page);
    // The note keeps its line inside the date column.
    for (const note of await page.getByText('sugerida', { exact: true }).all()) {
      expect(await note.evaluate((e) => e.getBoundingClientRect().width <= e.parentElement!.getBoundingClientRect().width)).toBe(true);
    }
    // State and company share one line, however long the company is. At 320 px a wide fallback font may move
    // the company to a second line, never more.
    const state = rows(page).first().getByText('12 días de atraso');
    expect(await state.evaluate((e) => e.parentElement!.getBoundingClientRect().height)).toBeLessThan(width < 360 ? 44 : 24);
    await shot(page, `suggested-${width}`);

    await page.getByTestId('projects-options').click();
    await page.getByRole('menuitem', { name: 'Filtrar y ordenar' }).click();
    const sheet = page.getByRole('dialog', { name: 'Filtrar y ordenar' });
    await expect(sheet).toBeVisible();
    await page.waitForTimeout(400);
    // The arrows of the fields ignore the pointer, and elementFromPoint would not see them.
    await page.addStyleTag({ content: '[role=dialog] * { pointer-events: auto !important; }' });
    const uncovered = () =>
      sheet.evaluate((dialog) => {
        const footer = dialog.querySelector('[data-testid=portafolio-limpiar]')!.parentElement!;
        const box = footer.getBoundingClientRect();
        for (let x = box.left + 1; x < box.right; x += 6) {
          for (let y = box.top + 1; y < Math.min(box.bottom, window.innerHeight); y += 6) {
            const top = document.elementFromPoint(x, y);
            if (top && !footer.contains(top)) return `${x},${y} ${top.tagName}`;
          }
        }
        return null;
      });
    // Puts each field under the footer in turn.
    for (const id of ['portafolio-filtro-empresa', 'portafolio-filtro-responsable', 'portafolio-filtro-desde', 'portafolio-filtro-hasta']) {
      await sheet.evaluate((dialog, testId) => {
        const field = dialog.querySelector(`[data-testid=${testId}]`)!.getBoundingClientRect();
        const footer = dialog.querySelector('[data-testid=portafolio-limpiar]')!.getBoundingClientRect();
        let box: Element | null = dialog.querySelector('[data-testid=portafolio-filtros]');
        while (box && box.scrollHeight <= box.clientHeight + 1) box = box.parentElement;
        box?.scrollBy(0, field.top - footer.top);
      }, id);
      await page.waitForTimeout(100);
      expect(await uncovered(), id).toBeNull();
      await shot(page, `sheet-${width}-${id.replace('portafolio-filtro-', '')}`);
    }
  });
}

test('320 px with large text and long names does not overflow', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page, MANY, { dark: true, palette: 'custom:#b4532a:#5c7a29' });
  await noSideScroll(page);
  await shot(page, 'narrow-theme-dark');
  await page.addStyleTag({ content: 'html { font-size: 24px !important; }' });
  await noSideScroll(page);
  await shot(page, 'narrow-large-text');
});

for (const width of [768, 900, 1440]) {
  test(`${width} px keeps the cards and the toolbar`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, FEW);
    await expect(page.getByTestId('projects-options')).toHaveCount(0);
    await expect(page.getByTestId('portafolio-indicadores')).toBeVisible();
    await expect(page.getByTestId('proyectos-nuevo')).toBeVisible();
    // Priority stays the usual order here.
    await expect(rows(page).first()).toContainText('Lanzamiento');
    await noSideScroll(page);
    await shot(page, `wide-${width}`);
  });
}
