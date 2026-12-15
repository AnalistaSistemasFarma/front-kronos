import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, caja, capturar, hilo, sesion, simularChat } from './chat-simulado';

/**
 * Chat · agents narrate with short bubbles (Nicolás, msgs 47272/47274, 2026-12-04):
 *  - consecutive bubbles of the same agent read as one sequence (name on the first, avatar on the last);
 *  - the message the person sends carries the device hint (x-client-device) for the agent.
 */
async function captureSentDevice(page: Page) {
  const sent: (string | null)[] = [];
  await page.route(/\/api\/chat\/conversations\/\d+\/messages(\?|$)/, async (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    sent.push(r.request().headers()['x-client-device'] ?? null);
    const now = new Date().toISOString();
    return r.fulfill({
      status: 201,
      json: {
        message: { id: 9001, role: 'user', body: 'Hola', createdAt: now, deliveredAt: null, readAt: null, attachments: [], author: { kind: 'user', id: 'u-yo', name: 'Laura', avatarUrl: null }, replyTo: null },
        notifiedAgents: [],
      },
    });
  });
  return sent;
}

async function expectGroupedAgentBubbles(page: Page) {
  // History: 1002 (sticker) and 1003 (text) from Orus, one minute apart → one group.
  const first = page.locator('.chat-msg', { has: page.locator('#msg-1002') });
  const last = page.locator('.chat-msg', { has: page.locator('#msg-1003') });
  await expect(last).toBeVisible();
  await expect(first).toHaveClass(/chat-msg--group-first/);
  await expect(last).toHaveClass(/chat-msg--group-last/);
  await expect(first.locator('.chat-msg__avatar--hueco')).toHaveCount(1);
  await expect(last.locator('.chat-msg__avatar:not(.chat-msg__avatar--hueco)')).toHaveCount(1);
  await expect(last.locator('.chat-bubble__author')).toHaveCount(0);
}

test.describe('Chat · burbujas seguidas y dispositivo · celular', () => {
  test.skip(!SECRET || REMOTO, 'Requiere NEXTAUTH_SECRET del servidor local (CI) para firmar la sesión de prueba.');
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('groups the agent bubbles and sends device=mobile', async ({ page, context, baseURL }) => {
    await sesion(context, baseURL!);
    await simularChat(page);
    const sent = await captureSentDevice(page);
    await page.goto('/process/chat?agent=horus');
    await expect(hilo(page).getByText('quedó en SharePoint')).toBeVisible();
    await expectGroupedAgentBubbles(page);
    await caja(page).fill('Hola');
    await page.getByRole('button', { name: 'Enviar mensaje' }).tap();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toBe('mobile');
    await capturar(page, 'celular-burbujas-seguidas');
  });
});

test.describe('Chat · burbujas seguidas y dispositivo · computador', () => {
  test.skip(!SECRET || REMOTO, 'Requiere NEXTAUTH_SECRET del servidor local (CI) para firmar la sesión de prueba.');
  test.use({ viewport: { width: 1366, height: 860 } });

  test('groups the agent bubbles and sends device=desktop', async ({ page, context, baseURL }) => {
    await sesion(context, baseURL!);
    await simularChat(page);
    const sent = await captureSentDevice(page);
    await page.goto('/process/chat?agent=horus');
    await expect(hilo(page).getByText('quedó en SharePoint')).toBeVisible();
    await expectGroupedAgentBubbles(page);
    await caja(page).fill('Hola');
    await page.getByRole('button', { name: 'Enviar mensaje' }).click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toBe('desktop');
    await capturar(page, 'computador-burbujas-seguidas');
  });
});
