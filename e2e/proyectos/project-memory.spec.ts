import { expect, test, type Page } from '@playwright/test';
import { capturar, REMOTO, SECRET, sesion, USUARIO } from '../chat/chat-simulado';

/**
 * Memory of a project: what its agents remember, with its source, and open to correction.
 * Simulated API and invented data. With CAPTURAS_DIR it leaves phone and desktop images.
 */

const AT = '2026-12-28T15:00:00.000Z';
const COMPANY = { idCompany: 3, companyName: 'Empresa Ejemplo' };
const AGENT = { idAgent: 7, code: 'demo', displayName: 'Asistente Demo', handle: 'demo_bot', avatarUrl: null, avatarVersion: null };

type Row = Record<string, unknown> & { id: number; kind: string; body: string; status: string };
const row = (id: number, kind: string, body: string, more: Partial<Row> = {}): Row => ({
  id,
  kind,
  body,
  responsible: null,
  date: '2026-12-28',
  status: 'active',
  replacedBy: null,
  idConversation: null,
  conversationTitle: null,
  idMessage: null,
  author: 'Asistente Demo',
  byAgent: true,
  updatedBy: null,
  updatedAt: AT,
  ...more,
});

const ROWS = () => [
  row(1, 'decision', 'El informe de ventas se entrega el primer lunes de cada mes.', { idConversation: 28, conversationTitle: 'Plan del informe mensual', idMessage: 501 }),
  row(2, 'owner', 'Revisa las cifras antes de la entrega.', { responsible: 'Persona Ejemplo', author: 'Laura', byAgent: false }),
  row(3, 'open_point', 'Falta confirmar si el informe incluye las devoluciones del trimestre anterior.'),
  row(4, 'fact', 'El archivo base está en https://example.com/una/ruta/muy/larga/sin/espacios/que/no/debe/desbordar/la/pantalla/del/celular.xlsx'),
  row(5, 'decision', 'El informe se entrega cada viernes.', { status: 'superseded', replacedBy: 1, updatedBy: 'Laura' }),
];
const HISTORY = [{ id: 1, action: 'superseded', before: 'El informe se entrega cada viernes.', after: 'El informe de ventas se entrega el primer lunes de cada mes.', who: 'Laura', at: AT }];

function project(canEdit: boolean) {
  return {
    idProject: 4,
    name: 'Informe mensual (ejemplo)',
    description: 'Proyecto de ejemplo.',
    instructions: null,
    company: COMPANY,
    profile: { key: 'demo', label: 'Demo' },
    myRole: canEdit ? 'owner' : 'viewer',
    archived: false,
    capabilities: { write: canEdit, contribute: canEdit, removeAny: canEdit, edit: canEdit, manageAgents: canEdit, manageMembers: canEdit, archive: canEdit, leave: !canEdit },
    createdAt: AT,
    updatedAt: AT,
    agents: [{ ...AGENT, disponible: true, puedoEscribir: true, canMention: true, motivo: null }], // english-check-ignore: fields of the project API
    members: [{ id: USUARIO.id, name: USUARIO.name, email: USUARIO.email, avatarUrl: null, role: canEdit ? 'owner' : 'viewer' }],
    files: [],
    conversations: [],
    links: { emails: [], requests: [] },
    memberCount: 1,
    conversationCount: 0,
    linkCount: 0,
    fileCount: 0,
    taskCount: 0,
    teamCount: 2,
  };
}

interface Options { canEdit?: boolean; canErase?: boolean; rows?: Row[]; dark?: boolean; failures?: number }

async function open(page: Page, options: Options = {}) {
  const { canEdit = true, rows = ROWS(), dark = false } = options;
  const { canErase = canEdit } = options;
  let failures = options.failures ?? 0;
  const sent: Array<{ method: string; body: Record<string, unknown> }> = [];
  const theme = { colorScheme: dark ? 'dark' : 'light', themePalette: 'gss' };
  await page.addInitScript((t) => localStorage.setItem('theme', t), theme.colorScheme);
  await page.route('**/api/auth/session', (r) => r.fulfill({ json: { user: { ...USUARIO, ...theme }, expires: '2099-01-01T00:00:00Z' } }));
  await page.route('**/api/user/theme', (r) => r.fulfill({ json: theme }));
  await page.route('**/api/correo/no-leidos', (r) => r.fulfill({ status: 403, json: { error: 'no mail' } }));
  await page.route('**/api/processes', (r) =>
    r.fulfill({
      json: [
        {
          id_process: 1,
          process: 'Tecnología',
          subprocesses: [
            {
              id_subprocess: 112,
              subprocess: 'Proyectos',
              subprocess_url: '/process/proyectos',
              subprocessUserCompanies: [{ id_subprocess_user_company: 1, companyUser: { id_company_user: 1, company: { id_company: 3, company: COMPANY.companyName } } }],
            },
          ],
        },
      ],
    })
  );
  await page.route('**/api/chat/pulse**', async (r) => {
    await new Promise((done) => setTimeout(done, 300));
    await r.fulfill({ json: { cursor: 900, events: [], statusCursor: AT, statuses: [] } });
  });
  await page.route(/\/api\/proyectos\/no-leidos/, (r) => r.fulfill({ json: { noLeidos: 0, mensajes: 0 } }));
  await page.route(/\/api\/proyectos\/4(\?|$)/, (r) => r.fulfill({ json: { project: project(canEdit) } }));
  await page.route(/\/api\/proyectos\/4\/equipo/, (r) => r.fulfill({ json: { items: [] } }));
  await page.route(/\/api\/proyectos\/4\/memoria/, async (r) => {
    const request = r.request();
    if (request.method() === 'GET' && failures-- > 0) return r.fulfill({ status: 500, json: { error: 'No se pudo leer la memoria.' } });
    if (request.method() === 'GET') return r.fulfill({ json: { items: rows, history: rows.length ? HISTORY : [], canEdit, canErase } });
    const body = request.postDataJSON() as Record<string, unknown>;
    sent.push({ method: request.method(), body });
    if (request.method() === 'POST') rows.unshift(row(9, String(body.kind), String(body.body), { author: 'Laura', byAgent: false }));
    else if (body.action === 'erase') {
      const at = rows.findIndex((m) => m.id === body.id);
      rows.splice(at, 1);
    } else rows.forEach((m) => m.id === body.id && (m.status = String(body.action)));
    return r.fulfill({ json: { ok: true } });
  });
  await page.goto('/process/proyectos/4?seccion=memoria');
  await expect(page.getByTestId(options.failures ? 'project-memory-error' : 'project-memory')).toBeVisible();
  return sent;
}

const items = (page: Page) => page.getByTestId('project-memory-item');
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('Projects · memory of the project', () => {
  test.skip(!SECRET || REMOTO, 'Needs the NEXTAUTH_SECRET of the local server to sign the test session.');
  test.beforeEach(async ({ context, baseURL }) => sesion(context, baseURL!));

  for (const [name, viewport] of [
    ['phone', { width: 390, height: 844 }],
    ['desktop', { width: 1366, height: 900 }],
  ] as const) {
    test(`${name}: list, replaced items, new item and resolved point`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const sent = await open(page);
      await expect(items(page)).toHaveCount(4);
      await expect(page.getByTestId('project-memory-source')).toContainText('Plan del informe mensual');
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      await capturar(page, `memory-${name}-list`);

      await page.getByText('Ver también lo reemplazado y lo retirado').click();
      await expect(items(page)).toHaveCount(5);
      await items(page).last().scrollIntoViewIfNeeded();
      await capturar(page, `memory-${name}-replaced`);

      await page.getByTestId('project-memory-new').click();
      await expect(page.getByTestId('project-memory-save')).toBeDisabled();
      await expect(page.getByText('Si la deja vacía, se guarda la fecha de hoy.')).toBeVisible();
      await page.getByTestId('project-memory-body').fill('El informe se envía en PDF.');
      await capturar(page, `memory-${name}-form`);
      await page.getByTestId('project-memory-save').click();
      await expect(items(page).first()).toContainText('El informe se envía en PDF.');
      expect(sent[0]).toMatchObject({ method: 'POST', body: { kind: 'decision', body: 'El informe se envía en PDF.' } });

      const point = items(page).filter({ hasText: 'Falta confirmar' });
      await point.getByRole('button', { name: 'Opciones del recuerdo' }).click();
      await expect(page.getByRole('menuitem', { name: 'Marcar como resuelto' })).toBeVisible();
      await capturar(page, `memory-${name}-menu`);
      await page.getByRole('menuitem', { name: 'Marcar como resuelto' }).click();
      await expect.poll(() => sent[1]).toMatchObject({ method: 'PATCH', body: { id: 3, action: 'resolved' } });
    });
  }

  for (const [name, viewport] of [
    ['phone', { width: 390, height: 844 }],
    ['desktop', { width: 1366, height: 900 }],
  ] as const) {
    test(`${name}: the owner deletes a replaced item for ever, after a confirmation`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const sent = await open(page);
      await page.getByText('Ver también lo reemplazado y lo retirado').click();
      const replaced = items(page).filter({ hasText: 'cada viernes' });
      await replaced.getByRole('button', { name: 'Opciones del recuerdo' }).click();
      await expect(page.getByRole('menuitem')).toHaveText(['Borrar definitivamente']);
      await page.getByRole('menuitem', { name: 'Borrar definitivamente' }).click();
      await expect(page.getByText('Nadie lo podrá ver ni recuperar.')).toBeVisible();
      expect(sent).toEqual([]);
      await capturar(page, `memory-${name}-erase`);
      await page.getByTestId('project-memory-erase').click();
      await expect(replaced).toHaveCount(0);
      expect(sent).toMatchObject([{ method: 'PATCH', body: { id: 5, action: 'erase' } }]);
    });
  }

  test('an editor does not see the option to delete for ever', async ({ page }) => {
    await open(page, { canErase: false });
    await items(page).first().getByRole('button', { name: 'Opciones del recuerdo' }).click();
    await expect(page.getByRole('menuitem', { name: 'Retirar' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Borrar definitivamente' })).toHaveCount(0);
  });

  test('a reader sees the memory but cannot change it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, { canEdit: false });
    await expect(items(page)).toHaveCount(4);
    await expect(page.getByText('avise al dueño o a un editor')).toBeVisible();
    await expect(page.getByText('corríjalo aquí')).toHaveCount(0);
    await expect(page.getByTestId('project-memory-new')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Opciones del recuerdo' })).toHaveCount(0);
    await capturar(page, 'memory-phone-reader');
  });

  test('after an error the person tries again and sees the list', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, { failures: 2 }); // The development server mounts the section twice.
    await capturar(page, 'memory-phone-error');
    await expect(async () => {
      await page.getByRole('button', { name: 'Reintentar' }).click({ timeout: 1000 });
      await expect(items(page)).toHaveCount(4, { timeout: 1000 });
    }).toPass();
    await expect(page.getByTestId('project-memory-error')).toHaveCount(0);
  });

  test('on the phone the active tab is always in view', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await expect(page.getByTestId('proyecto-tab-memoria')).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('proyecto-tab-conversaciones')).not.toBeInViewport({ ratio: 1 });
  });

  test('empty memory explains how it is filled, in dark mode too', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, { rows: [], dark: true });
    await expect(page.getByText('Todavía no hay recuerdos.')).toBeVisible();
    await capturar(page, 'memory-phone-empty-dark');
  });

  test('dark mode on desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await open(page, { dark: true });
    await expect(items(page)).toHaveCount(4);
    await capturar(page, 'memory-desktop-dark');
  });
});
