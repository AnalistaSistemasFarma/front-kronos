import { expect, type Page } from '@playwright/test';
import { CAPTURAS, USUARIO } from '../chat/chat-simulado';

/** Signed session and simulated API for «Mis solicitudes» and its form. No test creates a real request. */
export const COMPANIES = [
  { id_company: 3, company: 'Nativa Pharma' },
  { id_company: 4, company: 'Andina Salud' },
];

type RequestOptions = { status?: 1 | 2 | 3 | 7; company?: number; day?: string; closed?: string; consecutive?: string; user?: string };
const STATUS = { 1: 'Abierto', 2: 'Resuelto', 3: 'Cancelado', 7: 'Devuelta' };

export function request(id: number, subject: string, o: RequestOptions = {}) {
  const status = o.status ?? 1;
  return {
    id,
    consecutive: o.consecutive ?? null,
    subject,
    description: `Detalle de ${subject}`,
    status: STATUS[status],
    id_status_case: status,
    id_company: COMPANIES[o.company ?? 0].id_company,
    company: COMPANIES[o.company ?? 0].company,
    category: 'Jurídica',
    process: 'Contrato con proveedor',
    created_at: `${o.day ?? '2026-12-20'}T10:00:00.000Z`,
    date_resolution: o.closed ? `${o.closed}T10:00:00.000Z` : null,
    requester: USUARIO.name,
    user: o.user ?? 'Lina Prado',
    requester_image: null,
    user_image: null,
    resolution: '',
    executor_final: null,
    url: '',
  };
}

const step = (key: string, name: string, status: string, assignees: string[]) => ({ key, name, status, assignees, doneCount: 0, totalCount: 1, sequential: true });
export const FLOW = {
  steps: [step('t-1', 'Radicación', 'done', []), step('t-2', 'Revisión jurídica', 'current', ['Óscar Mena']), step('t-3', 'Firma', 'pending', [])],
  total: 3,
  done: 1,
  percent: 33,
  currentIndex: 2,
  currentName: 'Revisión jurídica',
  currentStarted: true,
};

export type MockOptions = { dark?: boolean; palette?: string; requests?: (ReturnType<typeof request> & { id_category?: number })[]; query?: string; failList?: boolean; extra?: () => Promise<void> };

export async function openRequests(page: Page, { dark = false, palette = 'gss', requests = [], query = '', failList = false, extra }: MockOptions = {}) {
  const state = { failList, exports: 0 };
  const theme = { colorScheme: dark ? 'dark' : 'light', themePalette: palette };
  await page.addInitScript((t) => {
    localStorage.setItem('theme', t.colorScheme);
    localStorage.setItem('theme-palette', t.themePalette);
    localStorage.setItem('selectedCompany', JSON.stringify({ id: 3 }));
  }, theme);
  await page.route('**/api/**', (r) => (r.request().method() === 'GET' ? r.fulfill({ json: {} }) : r.fulfill({ status: 501, json: { error: 'not simulated' } })));
  await page.route('**/api/auth/**', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/auth/session', (r) => r.fulfill({ json: { user: { ...USUARIO, ...theme }, expires: '2099-01-01T00:00:00Z' } }));
  await page.route('**/api/chat/access', (r) => r.fulfill({ json: { canUseChat: true, companies: [], agents: [] } }));
  await page.route('**/api/chat/conversations', (r) => r.fulfill({ json: { conversations: [] } }));
  await page.route('**/api/chat/pulse**', (r) => r.fulfill({ status: 403, json: {} }));
  await page.route('**/api/correo/no-leidos', (r) => r.fulfill({ json: { noLeidos: 0 } }));
  await page.route('**/api/meetings/recent', (r) => r.fulfill({ json: { enabled: true, meetings: [] } }));
  await page.route(/\/api\/requests-general\?/, (r) => (state.failList ? r.fulfill({ status: 500, json: { error: 'x' } }) : r.fulfill({ json: requests })));
  await page.route(/\/api\/requests-general\/flow-progress/, (r) => {
    const ids = new URL(r.request().url()).searchParams.get('ids')!.split(',');
    return r.fulfill({ json: { flows: Object.fromEntries(ids.filter((id) => Number(id) % 5 !== 0).map((id) => [id, FLOW])) } });
  });
  await page.route('**/api/requests-general/activities-requets', (r) => {
    state.exports += 1;
    return r.fulfill({ json: requests.map((x) => ({ id: x.id * 10, id_request_general: x.id, task: 'Revisión', id_status: 2, status_task: 'Resuelto' })) });
  });
  await page.route(/\/api\/requests-general\/consult-request/, (r) => r.fulfill({ json: { companies: COMPANIES, categories: [], processCategories: [], assignedUsers: [] } }));
  // Later routes win, so a test can replace any of the above.
  await extra?.();
  await page.goto(`/process/request-general/create-request${query}`);
  await page.addStyleTag({ content: 'nextjs-portal { display: none; }' });
  return state;
}

export const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

export const shot = async (page: Page, name: string, fullPage = false) => {
  if (!CAPTURAS) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${CAPTURAS}/${name}.png`, fullPage });
};
