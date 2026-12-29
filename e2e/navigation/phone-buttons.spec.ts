import { expect, test, type Page, type Route } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { hideDevOverlay } from '../fixtures/phone-layout';

/** Buttons that a phone cut or left outside the card (2026-12-28). Every one shows its whole text and takes the tap. */
const SHOTS = process.env.CAPTURAS_DIR;
const USER = { email: 'operator@example.com', name: 'Operator Demo', id: 'u-operator', role: 'user' };
const COMPANY = { idCompany: 1, companyName: 'Company A', canOperate: true, canManage: true };
const ROLES = ['OPERARIO', 'SUPERVISOR', 'INSPECTOR', 'JEFE_PROD'];
const LOG = {
  id: 11, idCompany: 1, consecutivo: 11, producto: 'Demo product', itemCode: 'P1', lote: 'L1', turno: 'MANANA', area: 'Packing', // english-check-ignore: fields of the process log API
  sapOp: null, sapOpDocNum: null, estado: 'ABIERTA', abiertaEn: '2026-12-15T11:00:00.000Z', abiertaPor: 'Demo', cerradaEn: null, cerradaPor: null, observacionCierre: null, // english-check-ignore: fields of the process log API
  operarios: [], operadores: [{ id: 7, nombre: 'Demo operator', activo: true }], inspector: null, jefe: null, registros: [], firmas: [], // english-check-ignore: fields of the process log API
  vistos: ROLES.map((rol) => ({ rol, estado: 'pendiente', designado: null, firma: null })), siguiente: 'SUPERVISOR', completa: false, idUsuarioSesion: 'u-1', // english-check-ignore: fields of the process log API
  puedeRegistrar: true, puedeGestionar: true, puedeCerrar: true, puedeVerificar: false, puedeVistoOperario: true, // english-check-ignore: fields of the process log API
};

async function open(page: Page, path: string, answer: (route: Route, path: string) => unknown = () => []) {
  await hideDevOverlay(page);
  await page.route('**/api/**', (r) => r.fulfill({ json: answer(r, new URL(r.request().url()).pathname) ?? [] }));
  await page.route('**/api/auth/session', (r) => r.fulfill({ json: { user: USER, expires: '2099-01-01T00:00:00Z' } }));
  await page.goto(path);
}

/** Whole text, whole button on the screen, and nothing on top of its centre or of its ends. */
async function readable(page: Page, names: (string | RegExp)[], shot: string) {
  for (const name of names) {
    const button = page.locator('button:visible, a:visible').filter({ hasText: name }).last();
    await expect(button, String(name)).toBeVisible();
    await expect
      .poll(
        () =>
          button.evaluate((el) => {
            const box = el.getBoundingClientRect();
            if (box.bottom > innerHeight - 80 || box.top < 80) el.scrollIntoView({ block: 'center' });
            const at = el.getBoundingClientRect();
            const label = el.querySelector('.mantine-Button-label')!;
            const text = document.createRange();
            text.selectNodeContents(label);
            const drawn = text.getBoundingClientRect();
            const shown = label.getBoundingClientRect();
            const problems: string[] = [];
            if (at.left < 0 || at.right > document.documentElement.clientWidth) problems.push(`outside ${at.left}..${at.right}`);
            if (drawn.width > shown.width + 1 || drawn.height > at.height || label.scrollWidth > label.clientWidth + 1) problems.push(`cut ${drawn.width}x${drawn.height} in ${shown.width}x${at.height}`);
            if (Math.abs(drawn.top + drawn.bottom - at.top - at.bottom) > 6) problems.push(`off centre: text ${drawn.top}..${drawn.bottom}, button ${at.top}..${at.bottom}`);
            for (const x of [at.left + 8, at.left + at.width / 2, at.right - 8]) {
              const top = document.elementFromPoint(x, at.top + at.height / 2);
              if (!top || !el.contains(top)) problems.push(`covered at ${x} by ${top?.className}`);
            }
            return problems;
          }),
        { message: String(name) }
      )
      .toEqual([]);
  }
  if (SHOTS) await page.waitForTimeout(500);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${shot}.png` });
}

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

const processLog = (_: Route, path: string) => {
  if (!path.startsWith('/api/bitacora-proceso')) return [];
  if (path.endsWith('/11')) return { orden: LOG }; // english-check-ignore: process log API
  if (path.endsWith('/pin')) return { configurado: true, bloqueado: false, intentosFallidos: 0 }; // english-check-ignore: process log API
  if (path.endsWith('/bitacora-proceso')) return { companies: [COMPANY], company: COMPANY, ordenes: [] }; // english-check-ignore: process log API
  return { operadores: [], actividades: [], areas: [], responsables: [], usuarios: [], supervisores: [], ops: [], margenCm: 3 }; // english-check-ignore: process log API
};

for (const width of [320, 390]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });

    test('process log: list and new log', async ({ page }) => {
      await open(page, '/process/bitacora-proceso', processLog);
      await readable(page, ['Catálogo', 'Nueva bitácora', 'Configurar PIN de bitácora'], `log-list-${width}`);
      await page.getByTestId('ot-nueva').tap();
      await readable(page, ['Cancelar', 'Abrir bitácora'], `log-new-${width}`);
    });

    test('process log: plant screen and report', async ({ page }) => {
      await open(page, '/process/bitacora-proceso/11?empresa=1', processLog);
      await readable(page, ['Informe', 'Visto bueno del operario', 'Cerrar bitácora'], `log-plant-${width}`);
      await page.getByTestId('ot-cerrar').tap();
      await readable(page, ['Cancelar', 'Sí, confirmo'], `log-confirm-${width}`);
      await page.goto('/process/bitacora-proceso/11/informe?empresa=1');
      await readable(page, ['Volver', 'Excel batch record', 'Imprimir'], `log-report-${width}`);
    });

    test('tickets: dashboard link and new case', async ({ page }) => {
      await open(page, '/process/help-desk/create-ticket', (_, path) => {
        if (path === '/api/help-desk/role') return { hasModuleAccess: true, isOperator: true, isRequester: false };
        if (path === '/api/help-desk/view_cases_dashboard') return { timeSeriesData: [] };
        if (path === '/api/requests-general/consult-request') return { companies: [] };
        if (path === '/api/requests-general/dashboard-access') return { dashboardAdmin: true };
      });
      await readable(page, ['Dashboard de tickets', 'Crear Nuevo Caso', 'Descargar XLSX'], `tickets-${width}`);
    });

    test('showcase: actions for the selected items', async ({ page }) => {
      const company = { idCompany: 1, companyName: 'Company A', canConsultar: true, canGestionar: true }; // english-check-ignore: showcase API
      const suggestion = { presentacion: null, familia: null, tipo: null, esParaTerceros: null, unidades: null, observacion: null }; // english-check-ignore: showcase API
      const item = { id: 1, itemCode: 'P1', itemName: 'Demo item', grupo: null, grupoNombre: null, pais: null, canal: 'SIN_DEFINIR', clienteMarca: null, activoEnSap: true, leidoEnSap: false, registroEstado: 'SIN_REGISTRO', sugerencia: suggestion }; // english-check-ignore: showcase API
      await open(page, '/process/vitrina/gestion', (_, path) => {
        if (path.endsWith('/bandeja')) return { items: [item], grupos: [], paises: [], gruposRyan: [], totalBandeja: 1 }; // english-check-ignore: showcase API
        if (path.endsWith('/alertas')) return { alertas: [], ultimaLectura: null }; // english-check-ignore: showcase API
        if (path.startsWith('/api/vitrina')) return { companies: [company], company };
      });
      await page.getByTestId('vitrina-bandeja-item').tap();
      await readable(page, ['Nueva presentación', 'Agregar a otra'], `showcase-${width}`);
    });

    for (const [path, names] of [
      ['admin-workflow', ['Replicar flujos', 'Crear Flujo De Trabajo']],
      ['workflows', ['Crear Flujo De Trabajo']],
    ] as const) {
      test(`workflows: ${path}`, async ({ page }) => {
        await open(page, `/process/request-general/${path}`, (_, api) => {
          if (api === '/api/requests-general/consult-request') return { companies: [], processCategories: [] };
          if (api.endsWith('/process-block')) return { canManage: false, blocks: [] };
          if (api.endsWith('/indicador')) return { empresas: [] }; // english-check-ignore: indicator API
        });
        await readable(page, [...names], `${path}-${width}`);
      });
    }
  });
}
