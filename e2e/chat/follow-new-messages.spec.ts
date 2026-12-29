import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, hilo, sesion, simularChat } from './chat-simulado';

/**
 * Chat · the thread stays on the newest message when many arrive (2026-12-29).
 *
 * After any touch in the thread, a scroll event read while the content had just
 * grown looked like "the person scrolled up": the thread stopped following and
 * the person had to go down by hand again and again.
 */
async function distanceAfterBurst(page: Page, gesture: 'touch' | 'wheel') {
  return hilo(page).evaluate(async (thread, kind) => {
    const viewport = thread.querySelector<HTMLElement>('.chat-thread__scroll .mantine-ScrollArea-viewport')!;
    const content = thread.querySelector<HTMLElement>('.chat-thread__contenido')!;
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const frames = async (n: number) => {
      for (let i = 0; i < n; i++) await frame();
    };
    // The person touches the thread and stays at the bottom.
    if (kind === 'wheel') viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: 10, bubbles: true }));
    else viewport.dispatchEvent(new Event('touchmove', { bubbles: true }));
    viewport.scrollTop = viewport.scrollHeight;
    await frames(10);
    // Messages arrive one after another; each one also produces a scroll event
    // before the thread goes back to the bottom.
    for (let i = 0; i < 6; i++) {
      const block = document.createElement('div');
      block.style.height = '260px';
      block.style.flexShrink = '0';
      content.append(block);
      viewport.scrollTop += 5;
      await frames(6);
    }
    await frames(30);
    return viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
  }, gesture);
}

for (const [name, viewport, gesture] of [
  ['phone', { width: 390, height: 844 }, 'touch'],
  ['computer', { width: 1440, height: 900 }, 'wheel'],
] as const) {
  test.describe(`Chat · follow new messages · ${name}`, () => {
    test.skip(!SECRET || REMOTO, 'Requiere NEXTAUTH_SECRET del servidor local (CI) para firmar la sesión de prueba.');
    test.use({ viewport });

    test('several messages in a row leave the thread at the bottom', async ({ context, baseURL, page }) => {
      await sesion(context, baseURL!);
      await simularChat(page, { largo: true });
      await page.goto('/process/chat?agent=horus');
      await expect(hilo(page).locator('.chat-sticker-anim')).toHaveCount(1);
      expect(await distanceAfterBurst(page, gesture)).toBeLessThan(2);
    });
  });
}
