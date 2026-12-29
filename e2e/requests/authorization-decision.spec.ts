import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { openDetail, shotDetail, type Call, type DetailOptions } from './detail-mock';

/**
 * Authorizing and rejecting. What «Autorizaciones» sends was recorded on its page of 2026-12-28, before its
 * dialogs and its call were shared with the detail of a request on phones: both screens must send the same.
 * Everything is simulated: no test decides on a real authorization.
 * RECORD_CALLS=1 writes the file again: only for a change that was agreed on.
 */
const RECORDING = path.join(__dirname, 'authorization-decision-calls.json');
const recorded: Record<string, Call[]> = existsSync(RECORDING) ? JSON.parse(readFileSync(RECORDING, 'utf8')) : {};
const PAYMENT: DetailOptions = { role: 'assignee', taskStatus: 4, authorization: true, kind: 'payment' };

const confirmation = (page: Page) => page.getByRole('dialog', { name: 'Confirmar autorización' });
const rejection = (page: Page) => page.getByRole('dialog', { name: /^Rechazar 1 solicitud/ });

const CASES: { name: string; act: (page: Page, press: (name: 'Autorizar' | 'Rechazar') => Promise<void>) => Promise<void> }[] = [
  {
    name: 'authorize',
    act: async (page, press) => {
      await press('Autorizar');
      await expect(confirmation(page)).toContainText('#4821');
      await confirmation(page).getByRole('button', { name: 'Autorizar', exact: true }).click();
    },
  },
  {
    name: 'authorize and cancel sends nothing',
    act: async (page, press) => {
      await press('Autorizar');
      await confirmation(page).getByRole('button', { name: 'Cancelar' }).click();
      await expect(confirmation(page)).toHaveCount(0);
    },
  },
  {
    name: 'reject',
    act: async (page, press) => {
      await press('Rechazar');
      await rejection(page).getByRole('button', { name: '+ Falta soporte documental' }).click();
      await rejection(page).getByRole('button', { name: '+ Información incompleta' }).click();
      const reason = rejection(page).getByLabel('Motivo del rechazo');
      await reason.fill(`${await reason.inputValue()}. Adjunte el acta.  `);
      await rejection(page).getByRole('button', { name: 'Rechazar', exact: true }).click();
    },
  },
  {
    name: 'reject without a reason sends nothing',
    act: async (page, press) => {
      await press('Rechazar');
      await rejection(page).getByLabel('Motivo del rechazo').fill('   ');
      await rejection(page).getByRole('button', { name: 'Rechazar', exact: true }).click();
      await expect(rejection(page).getByText('El motivo es obligatorio')).toBeVisible();
    },
  },
];

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

async function compare(name: string, calls: Call[], page: Page) {
  if (process.env.RECORD_CALLS) {
    await page.waitForTimeout(1500);
    recorded[name] = calls;
    writeFileSync(RECORDING, `${JSON.stringify(recorded, null, 2)}\n`);
    return;
  }
  await expect.poll(() => calls.length).toBe(recorded[name].length);
  await page.waitForTimeout(400);
  expect(JSON.stringify(calls)).toBe(JSON.stringify(recorded[name]));
}

test.describe('Autorizaciones', () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  const press = (page: Page) => (name: string) => page.getByRole('button', { name, exact: true }).first().click();

  for (const c of CASES) {
    test(c.name, async ({ page }) => {
      const { calls } = await openDetail(page, 'board', PAYMENT);
      await expect(page.getByText('#4821').first()).toBeVisible();
      await c.act(page, press(page));
      await compare(c.name, calls, page);
    });
  }

  test('a signature has its own path', async ({ page }) => {
    const { calls } = await openDetail(page, 'board', { ...PAYMENT, kind: 'plain', authorizationKind: 'signature' });
    await expect(page.getByText('#4821').first()).toBeVisible();
    await press(page)('Autorizar');
    await confirmation(page).getByRole('button', { name: 'Autorizar y firmar' }).click();
    await expect(page).toHaveURL(/orionAction=sign/);
    await compare('a signature has its own path', calls, page);
  });
});

for (const target of ['request', 'task'] as const) {
  test.describe(`phone, detail of the ${target}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const press = (page: Page) => (name: 'Autorizar' | 'Rechazar') => page.getByTestId(name === 'Autorizar' ? 'detail-authorize' : 'detail-reject').click();

    for (const c of CASES) {
      test(`${c.name}: the same as Autorizaciones`, async ({ page }) => {
        const { calls } = await openDetail(page, target, { ...PAYMENT, dark: true });
        await expect(page.getByTestId('detail-authorize')).toBeInViewport();
        await c.act(page, press(page));
        await compare(c.name, calls, page);
      });
    }
  });
}

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const position = (page: Page) => page.getByTestId('detail-position');
  const authorize = async (page: Page) => {
    await page.getByTestId('detail-authorize').click();
    await confirmation(page).getByRole('button', { name: 'Autorizar', exact: true }).click();
  };

  test('authorizing shows the next step and leaves nothing to decide', async ({ page }) => {
    await openDetail(page, 'request', { ...PAYMENT, dark: true });
    await expect(position(page)).toContainText('Le toca autorizar');
    await shotDetail(page, 'decision-authorize-dark');
    await page.getByTestId('detail-authorize').click();
    await expect(confirmation(page)).toBeVisible();
    await shotDetail(page, 'decision-confirm-dark');
    await confirmation(page).getByRole('button', { name: 'Autorizar', exact: true }).click();
    await expect(position(page)).toContainText('Firma');
    await expect(page.getByTestId('detail-authorize')).toHaveCount(0);
    await shotDetail(page, 'decision-authorized-dark');
  });

  test('rejecting returns the request with its reason', async ({ page }) => {
    await openDetail(page, 'request', { ...PAYMENT, dark: true });
    await page.getByTestId('detail-reject').click();
    await rejection(page).getByRole('button', { name: '+ Falta soporte documental' }).click();
    await shotDetail(page, 'decision-reject-dark');
    await rejection(page).getByRole('button', { name: 'Rechazar', exact: true }).click();
    await expect(position(page)).toContainText('Devuelta para corregir');
    await expect(page.getByTestId('detail-reason')).toContainText('Falta soporte documental');
    await expect(page.getByTestId('detail-authorize')).toHaveCount(0);
    await shotDetail(page, 'decision-rejected-dark');
  });

  test('refused by the server: its text, and nothing is lost', async ({ page }) => {
    await openDetail(page, 'request', { ...PAYMENT, decisionFails: 'refused' });
    await authorize(page);
    await expect(page.getByText('Esta autorización ya fue decidida por otra persona.')).toBeInViewport();
    await shotDetail(page, 'decision-refused-light');
  });

  test('no answer: it says to check, and shows the real state', async ({ page }) => {
    const { calls } = await openDetail(page, 'request', { ...PAYMENT, decisionFails: 'lost' });
    await authorize(page);
    await expect(page.getByText('No hubo respuesta. Revise aquí el estado antes de intentar de nuevo.')).toBeVisible();
    await expect(position(page)).toContainText('Firma');
    await expect(page.getByTestId('detail-authorize')).toHaveCount(0);
    expect(calls).toHaveLength(1);
  });

  test('two quick taps send one decision', async ({ page }) => {
    const { calls } = await openDetail(page, 'request', PAYMENT);
    await page.getByTestId('detail-authorize').click();
    await confirmation(page)
      .getByRole('button', { name: 'Autorizar', exact: true })
      .evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
      });
    await expect(position(page)).toContainText('Firma');
    expect(calls).toHaveLength(1);
  });

  test('a shared authorization can be taken here, as in Autorizaciones', async ({ page }) => {
    await openDetail(page, 'request', { ...PAYMENT, shared: true });
    await expect(page.getByTestId('detail-authorize')).toBeVisible();
  });

  for (const authorizationKind of ['signature', 'review'] as const) {
    test(`a ${authorizationKind} keeps its own path`, async ({ page }) => {
      const { calls } = await openDetail(page, 'request', { ...PAYMENT, kind: 'plain', authorizationKind });
      await expect(position(page)).toContainText('Le toca autorizar');
      await expect(page.getByTestId('detail-authorize')).toHaveCount(0);
      await page.getByTestId('detail-primary').click();
      await expect(page).toHaveURL(/\/process\/authorization/);
      expect(calls).toEqual([]);
    });
  }

  for (const role of ['requester', 'owner', 'viewer'] as const) {
    test(`nothing to decide for the ${role}`, async ({ page }) => {
      await openDetail(page, 'request', { role, taskStatus: 4, kind: 'payment' });
      await expect(position(page)).toBeVisible();
      await page.waitForTimeout(800);
      await expect(page.getByTestId('detail-authorize')).toHaveCount(0);
      await expect(page.getByTestId('detail-reject')).toHaveCount(0);
    });
  }
});
