import { expect, test } from '@playwright/test';
import { REMOTO, SECRET, hilo, sesion, simularChat } from './chat-simulado';

/**
 * Chat · a scroll up right after a layout change is not undone (2026-12-22).
 *
 * The thread re-anchors to the bottom two frames after its content changes
 * size. If the person scrolled up inside those two frames, the queued re-anchor
 * still saw the old "at the bottom" flag and pulled the thread back down.
 * The test reproduces that exact frame order, without depending on CPU speed.
 */
test.describe('Chat · scroll up while the thread settles', () => {
  test.skip(!SECRET || REMOTO, 'Requiere NEXTAUTH_SECRET del servidor local (CI) para firmar la sesión de prueba.');
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a queued re-anchor does not pull the thread back to the bottom', async ({ context, baseURL, page }) => {
    await sesion(context, baseURL!);
    await simularChat(page, { largo: true });
    await page.goto('/process/chat?agent=horus');
    // The first message is only drawn with the full history.
    await expect(hilo(page).locator('.chat-sticker-anim')).toHaveCount(1);

    const scroll = await hilo(page).evaluate(async (thread) => {
      const viewport = thread.querySelector<HTMLElement>('.chat-thread__scroll .mantine-ScrollArea-viewport')!;
      const content = thread.querySelector<HTMLElement>('.chat-thread__contenido')!;
      const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const grow = () => {
        const block = document.createElement('div');
        block.style.height = '200px';
        block.style.flexShrink = '0';
        content.append(block);
      };
      const distance = () => viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;

      // Frame 0: the content grows; its re-anchor is due in frame 2.
      await frame();
      grow();
      // Frame 1: the person scrolls up; the scroll event arrives in frame 2.
      await frame();
      viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -10_000, bubbles: true }));
      viewport.scrollTop = 0;
      for (let i = 0; i < 10; i++) await frame();
      const afterScrollUp = viewport.scrollTop;

      // Back at the bottom, the thread follows new content again.
      viewport.scrollTop = viewport.scrollHeight;
      for (let i = 0; i < 10; i++) await frame();
      grow();
      for (let i = 0; i < 10; i++) await frame();
      return { afterScrollUp, distanceAtBottom: distance() };
    });

    expect(scroll.afterScrollUp).toBe(0);
    expect(scroll.distanceAtBottom).toBeLessThan(2);
  });
});
