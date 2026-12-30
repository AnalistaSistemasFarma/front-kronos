import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { openDetail, REQUEST_ID, shotDetail } from './detail-mock';

/** SAP draft of an expense legalization, seen from the task of accounting. Invented data, SAP is never called. */
const PROBLEM = 'Fila 2: el proveedor con NIT 901000111 no está registrado en SAP.';
const DRAFT = { number: 793, state: 'Borrador', journal: '', total: 323440, lines: 4, complete: true };

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

const card = (page: Page) => page.getByTestId('legalization-draft').filter({ visible: true });

for (const [name, viewport] of [['phone', { width: 390, height: 844 }], ['computer', { width: 1440, height: 900 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport });

    test('accounting sees what is missing and creates the draft', async ({ page }) => {
      const sent: unknown[] = [];
      // Registered after the general mock, so it answers first.
      await openDetail(page, 'task', { role: 'assignee', kind: 'payment' });
      await page.route(/\/api\/legalizations\/draft/, (r) => {
        if (r.request().method() === 'GET') return r.fulfill({ json: { applies: true, canCreate: true, draft: null, problems: [PROBLEM] } });
        sent.push(r.request().postDataJSON());
        return r.fulfill({ json: { applies: true, canCreate: true, draft: DRAFT, problems: [] } });
      });
      await page.reload();
      await expect(card(page)).toContainText(PROBLEM);
      await card(page).scrollIntoViewIfNeeded();
      await shotDetail(page, `legalization-missing-${name}`);
      await card(page).getByRole('button', { name: 'Crear borrador' }).click();
      await expect(card(page)).toContainText('Número 793 · 4 líneas · $ 323.440');
      await expect(card(page).getByRole('button')).toHaveCount(0);
      expect(sent).toEqual([{ requestId: REQUEST_ID }]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await shotDetail(page, `legalization-draft-${name}`);
    });

    test('who creates suppliers sees which ones, and what to do', async ({ page }) => {
      await openDetail(page, 'task', { role: 'assignee', kind: 'payment' });
      await page.route(/\/api\/legalizations\/draft/, (r) =>
        r.fulfill({ json: { applies: true, canCreate: false, draft: null, problems: [], suppliers: [{ nit: '901000111', name: 'CAFE DEMO S.A.S.' }] } }));
      await page.reload();
      await expect(card(page)).toContainText('Falta crear un proveedor en SAP');
      await expect(card(page)).toContainText('CAFE DEMO S.A.S. · NIT 901000111');
      await expect(card(page).getByRole('button')).toHaveCount(0);
      await card(page).scrollIntoViewIfNeeded();
      await shotDetail(page, `legalization-suppliers-${name}`);
    });

    test('other requests show nothing', async ({ page }) => {
      await openDetail(page, 'request', { kind: 'payment' });
      await expect(page.getByText('Contrato con proveedor').or(page.getByText('Pago del servicio de aseo de diciembre')).first()).toBeVisible();
      await expect(page.getByTestId('legalization-draft')).toHaveCount(0);
    });
  });
}
