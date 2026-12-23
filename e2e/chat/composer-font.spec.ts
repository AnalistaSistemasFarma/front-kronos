import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, USUARIO, caja, hilo, sesion, simularChat } from './chat-simulado';

/**
 * Typed text looks like the rest of the app (2026-12-22, msg 60448).
 *
 * With the «Google Sans Flex» interface font the messages were weight 550 and the composer 400, so
 * the same words looked thinner while typing. For every interface font this checks the COMPUTED
 * family and weight: composer = messages, and plain form controls = body text.
 */

const FONT_KEYS = ['sistema', 'sapsend', 'gemini'];

const PROBES = `
  <div id="font-probes" style="position:fixed;left:0;top:0;opacity:0;pointer-events:none">
    <input data-probe="input" />
    <textarea data-probe="textarea"></textarea>
    <select data-probe="select"><option>A</option></select>
    <input data-probe="mantine" class="mantine-Input-input m_8fb7ebe7" />
  </div>`;

async function openChat(page: Page, font: string) {
  await simularChat(page);
  // The profile wins over localStorage once the session loads: both carry the font.
  await page.route('**/api/auth/session', (r) =>
    r.fulfill({ json: { user: { ...USUARIO, uiFont: font }, expires: '2099-01-01T00:00:00Z' } })
  );
  await page.addInitScript((key) => localStorage.setItem('theme-font', key), font);
  await page.goto('/process/chat');
  await page.getByText('Orus').first().click();
  await expect(caja(page)).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-font', font);
}

const face = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const { fontFamily, fontWeight } = getComputedStyle(el);
      return { fontFamily, fontWeight };
    });

test.describe('Chat · composer font', () => {
  test.skip(!SECRET || REMOTO, 'Needs the NEXTAUTH_SECRET of the local server (CI) to sign the test session.');

  for (const font of FONT_KEYS) {
    test(`typed text has the family and weight of the app (${font})`, async ({ page, context, baseURL }) => {
      await sesion(context, baseURL!);
      await openChat(page, font);
      await expect(hilo(page).locator('.chat-md').first()).toBeVisible();
      await caja(page).fill('hola mundo');

      const composer = await face(page, 'textarea.chat-composer__input');
      expect(composer).toEqual(await face(page, '.chat-thread .chat-md'));

      const body = await face(page, 'body');
      expect(composer.fontFamily).toBe(body.fontFamily);
      await page.evaluate((html) => document.body.insertAdjacentHTML('beforeend', html), PROBES);
      for (const probe of ['input', 'textarea', 'select', 'mantine']) {
        expect(await face(page, `[data-probe="${probe}"]`), probe).toEqual(body);
      }

      // One line stays one line: the weight must not change the height of the pill.
      expect(await caja(page).evaluate((el) => (el as HTMLElement).offsetHeight)).toBe(40);
    });
  }
});
