import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { layoutProblems } from '../fixtures/phone-layout';
import { openDetail, shotDetail } from '../requests/detail-mock';

/**
 * Cursor of the person (2026-12-30): with a drawing, every cursor of the page uses it (own CSS, Mantine, inline
 * styles and links). Without one, on a phone and in the public pages nothing changes. Everything is simulated.
 */
const PREFS = '**/api/profile/ui-preferences';

async function open(page: Page, value: unknown, status = 200) {
  await openDetail(page, 'board', {});
  const saved: { key: string; value: unknown }[] = [];
  await page.route(PREFS, (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { prefs: value ? { 'appearance.cursor': value } : {} } });
    saved.push(r.request().postDataJSON());
    return r.fulfill({ status, json: {} });
  });
  await page.goto('/profile?seccion=cursor');
  await expect(page.getByRole('radio', { name: /Original/ })).toBeVisible();
  return saved;
}

const root = (page: Page) => page.locator('html');
/** Cursor that the browser would show on an element. */
const cursorOf = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => getComputedStyle(el).cursor);

/** Adds the kinds of rules that the app has, to look at them with a drawing and without it. */
const SAMPLE = `<style>
  .probe-pointer { cursor: pointer; } @media (min-width: 1px) { .probe-column { cursor: col-resize; } }
  .probe-off:disabled { cursor: not-allowed; } .probe-inherit { cursor: inherit; } .probe-copy { cursor: copy; }
</style>
<div class='probe-pointer'><p id='probe-inside'>x</p><span class='probe-inherit'>x</span></div>
<div class='probe-column'>x</div><button class='probe-off' disabled>x</button><div class='probe-copy'>x</div>
<div id='probe-inline' style='cursor: grabbing'>x</div><a id='probe-link' href='#x'>x</a><p id='probe-text'>x</p>
<input id='probe-input'><input id='probe-check' type='checkbox'>`;
async function sample(page: Page) {
  await page.evaluate((html) => {
    const box = document.createElement('div');
    box.innerHTML = html;
    document.querySelector('main')!.append(box);
  }, SAMPLE);
}

test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');
// A service worker would answer before the simulated API in WebKit.
test.use({ serviceWorkers: 'block' });
test.beforeEach(({ context, baseURL }) => sesion(context, baseURL!));

test('without a choice the page keeps the cursor of the computer', async ({ page }) => {
  await open(page, null);
  await sample(page);
  await page.waitForTimeout(600);
  await expect(root(page)).not.toHaveAttribute('data-cursor', /./);
  await expect(page.locator('style[data-cursor-style]')).toHaveCount(0);
  expect(await cursorOf(page, '.probe-pointer')).toBe('pointer');
  expect(await cursorOf(page, 'html')).toBe('auto');
});

test('a drawing reaches the CSS of the app, Mantine, inline styles and text, and goes away', async ({ page }) => {
  await open(page, { set: 'ink', size: 'large' });
  await expect(root(page)).toHaveAttribute('data-cursor', 'ink');
  await sample(page);
  const ends = async (selector: string, state: string) =>
    expect.poll(() => cursorOf(page, selector), { message: selector }).toMatch(new RegExp(`^url\\("data:image/svg\\+xml,.*width%3D%2248%22.*"\\).*, ${state}$`));
  await ends('html', 'default');
  await ends('.probe-pointer', 'pointer');
  await ends('.probe-inherit', 'pointer');
  await ends('#probe-inside', 'pointer');
  await ends('.probe-column', 'ew-resize');
  await ends('.probe-off', 'not-allowed');
  await ends('#probe-inline', 'grabbing');
  await ends('#probe-link', 'pointer');
  await ends('#probe-text', 'text');
  await ends('#probe-input', 'text');
  await ends('#probe-check', 'default');
  await ends('main button.mantine-UnstyledButton-root:not(:disabled)', 'pointer');
  expect(await cursorOf(page, '.probe-copy')).toBe('copy');

  await page.getByRole('radio', { name: /Original/ }).click();
  await expect(root(page)).not.toHaveAttribute('data-cursor', /./);
  expect(await cursorOf(page, '.probe-pointer')).toBe('pointer');
  expect(await cursorOf(page, '.probe-column')).toBe('col-resize');
  expect(await cursorOf(page, '#probe-inline')).toBe('grabbing');
  expect(await cursorOf(page, 'html')).toBe('auto');
});

test('turns while something is busy under the mouse, and gives the cursor back', async ({ page }) => {
  await open(page, { set: 'soft', size: 'normal' });
  await expect(root(page)).toHaveAttribute('data-cursor', 'soft');
  const tile = page.getByText('Espera', { exact: true });
  // Only the innermost element under the mouse changes: the tile or its drawing.
  const inline = () => tile.evaluate((el: HTMLElement) => (el.querySelector('img') ?? el).style.cursor || el.style.cursor);
  await tile.hover();
  await expect.poll(inline).toMatch(/^url.*wait$/);
  const first = await inline();
  await expect.poll(inline).not.toBe(first);
  await page.getByText('Ampliar', { exact: true }).hover();
  await expect.poll(inline).toBe('wait');
});

test.describe('less motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  test('the busy cursor stays still', async ({ page }) => {
    await open(page, { set: 'soft', size: 'normal' });
    await expect(root(page)).toHaveAttribute('data-cursor', 'soft');
    const tile = page.getByText('Espera', { exact: true });
    await tile.hover();
    await page.waitForTimeout(700);
    await expect(page.locator('main [style*="data:image"]')).toHaveCount(0);
    expect(await tile.evaluate((el) => getComputedStyle(el).cursor)).toMatch(/^url.*wait$/);
  });
});

test('a public page keeps the cursor of the computer', async ({ page }) => {
  await open(page, { set: 'ink', size: 'normal' });
  await expect(root(page)).toHaveAttribute('data-cursor', 'ink');
  await page.goto('/login');
  await page.waitForTimeout(800);
  await expect(root(page)).not.toHaveAttribute('data-cursor', /./);
});

test('says when the choice was not saved', async ({ page }) => {
  await open(page, null, 503);
  await page.getByRole('radio', { name: /Tinta/ }).click();
  await expect(page.getByText('No se pudo guardar. El cambio vale solo hasta que recargue la página.')).toBeVisible();
  await expect(root(page)).toHaveAttribute('data-cursor', 'ink');
});

test('settings on a computer: chooses with the mouse and the keyboard, and changes the size', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  const saved = await open(page, null);
  await expect(page.getByText('Tamaño', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/En el celular no hay cursor/)).toBeHidden();
  await page.getByRole('radio', { name: /Tinta/ }).click();
  await expect.poll(() => saved.at(-1)).toEqual({ key: 'appearance.cursor', value: { set: 'ink', size: 'normal' } });
  // Safari does not move the focus to a button on click.
  await page.getByRole('radio', { name: /Tinta/ }).focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => saved.at(-1)?.value).toEqual({ set: 'soft', size: 'normal' });
  await page.getByText('Grande', { exact: true }).click();
  await expect.poll(() => saved.at(-1)?.value).toEqual({ set: 'soft', size: 'large' });
  await expect(page.getByRole('radio', { name: /Suave/ })).toBeChecked();
  const broken = await page.locator('main img[src^="data:image/svg"]').evaluateAll((all) => all.filter((i) => !(i as HTMLImageElement).naturalWidth).length);
  expect(broken).toBe(0);
  await shotDetail(page, 'cursor-settings-computer');
  await page.getByRole('button', { name: 'Activar modo oscuro' }).first().click();
  await expect(root(page)).toHaveAttribute('data-cursor', 'soft');
  await shotDetail(page, 'cursor-settings-computer-dark');
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('explains that there is no cursor, saves the choice and draws nothing on the page', async ({ page }) => {
    const saved = await open(page, { set: 'accent', size: 'normal' });
    await expect(page.getByText(/En el celular no hay cursor/)).toBeVisible();
    await expect(page.getByRole('radio', { name: /Color de la paleta/ })).toBeChecked();
    expect(await layoutProblems(page, ['main'])).toEqual([]);
    await shotDetail(page, 'cursor-settings-phone');
    await page.getByRole('radio', { name: /Píxel/ }).tap();
    await expect.poll(() => saved.at(-1)?.value).toEqual({ set: 'pixel', size: 'normal' });
    await expect(root(page)).not.toHaveAttribute('data-cursor', /./);
  });
});
