import { expect, test } from '@playwright/test';
import { REMOTO, SECRET, sesion, simularChat } from './chat-simulado';

/** Old conversation of a retired agent (2026-12-28): it opens like any other thread, read only. */
const company = { idCompany: 3, companyName: 'ONE LATAM PHARMA', isPrimary: true };
const retired = {
  idAgent: 1,
  code: 'horus',
  displayName: 'Orus',
  sortOrder: 1,
  handle: null,
  avatarUrl: null,
  avatarVersion: null,
  description: null,
  companies: [company],
  busy: false,
  retired: true,
};

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeEach(async ({ context, page, baseURL }) => {
  await sesion(context, baseURL!);
  await simularChat(page);
  await page.route('**/api/chat/access', (r) =>
    r.fulfill({
      json: {
        canUseChat: true,
        canBroadcast: false,
        canCreateGroups: false,
        canMessagePeople: false,
        companies: [company],
        agents: [],
        retiredAgents: [retired],
      },
    })
  );
});

test('the thread of a retired agent fills the phone screen, without the list above it', async ({ page }) => {
  await page.goto('/process/chat?agent=horus');
  await expect(page.getByTestId('chat-solo-lectura')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Chat', exact: true })).toHaveCount(0);
  await expect.poll(async () => (await page.locator('.chat-thread').first().boundingBox())!.y).toBeLessThan(120);
});

test('the list says it is retired, not available', async ({ page }) => {
  await page.goto('/process/chat');
  await page.getByRole('tab', { name: /^Agentes/ }).tap();
  const row = page.getByRole('button', { name: 'Abrir el chat con Orus' }).last();
  await expect(row).toContainText('Retirado · solo lectura');
  await expect(row).not.toContainText('Disponible');
});
