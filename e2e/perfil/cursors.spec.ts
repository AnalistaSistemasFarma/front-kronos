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
  // The router writes the history when it starts: in WebKit that write would interrupt the next navigation.
  await page.waitForLoadState('networkidle');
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
  await ends('html', 'auto');
  await ends('.probe-pointer', 'pointer');
  await ends('.probe-inherit', 'pointer');
  await ends('#probe-inside', 'pointer');
  await ends('.probe-column', 'ew-resize');
  await ends('.probe-off', 'not-allowed');
  await ends('#probe-inline', 'grabbing');
  await ends('#probe-link', 'pointer');
  await ends('#probe-text', 'auto');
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

/** Texts of the kinds that the first version got wrong. The boxes are much wider than their text. */
const TEXTS = `<style>
  #texts > *, #texts td, #texts th { width: 300px; font-size: 16px; line-height: 20px; text-align: left; } #texts .copy { cursor: copy; } #texts .none { cursor: none; }
</style><div id='texts' style='position: fixed; inset: 0 auto auto 0; z-index: 9999; background: white'>
<div id='t-div'>Some text</div><p id='t-p'>Some text</p><h2 id='t-h2'>Some text</h2>
<table><tbody><tr><th id='t-th'>Some text</th></tr><tr><td id='t-td'>Some text</td></tr></tbody></table>
<div><span id='t-span'>Some text</span></div><div id='t-off' style='user-select: none'>Some text</div>
<div class='copy'><p id='t-copy'>Some text</p></div><div class='none'><p id='t-none'>Some text</p></div>
<div style='cursor: pointer'><p id='t-card'>Some text</p></div>
<input id='t-input' value='Some text'><input id='t-input-off' value='Some text' disabled><textarea id='t-area-off' disabled>Some text</textarea>
<div id='t-edit' contenteditable=''><p id='t-edit-p'>Some text</p></div><div id='t-read' contenteditable='false'><p id='t-read-p'>Some text</p></div>
<div id='t-busy' contenteditable='true'><p id='t-busy-p' style='cursor: wait'>Some text</p></div></div>`;

test('the text cursor shows over letters, like the native one, and nowhere else', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await open(page, { set: 'soft', size: 'normal' });
  await expect(root(page)).toHaveAttribute('data-cursor', 'soft');
  await page.evaluate((html) => document.body.insertAdjacentHTML('beforeend', html), TEXTS);
  await page.evaluate(() => {
    const changes: string[] = [];
    for (const id of ['t-read', 't-busy', 't-edit']) new MutationObserver((all) => changes.push(...all.map((m) => `${id} ${m.attributeName}`))).observe(document.getElementById(id)!, { subtree: true, attributes: true });
    Object.assign(window, { editorChanges: changes });
  });
  /** Moves the mouse to a point of the element and reads the cursor that it shows. */
  const at = async (id: string, x: number, state: string) => {
    const box = (await page.locator(`#${id}`).boundingBox())!;
    await page.mouse.move(box.x + x, box.y + 10);
    await expect.poll(() => cursorOf(page, `#${id}`).then((c) => /[a-z-]+$/.exec(c)?.[0]), { message: `${id} at ${x}` }).toBe(state);
  };
  for (const id of ['t-div', 't-p', 't-h2', 't-th', 't-td', 't-read-p']) {
    await at(id, 20, 'text');
    await at(id, 280, 'auto');
  }
  await at('t-span', 20, 'text');
  await at('t-off', 20, 'auto');
  await at('t-copy', 20, 'copy');
  await at('t-none', 20, 'none');
  await at('t-card', 20, 'pointer');
  await at('t-input', 20, 'text');
  await at('t-input-off', 20, 'default');
  await at('t-area-off', 20, 'default');
  await at('t-edit-p', 280, 'text');
  await at('t-busy-p', 20, 'wait');
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as unknown as { editorChanges: string[] }).editorChanges)).toEqual([]);

  // A selection keeps the text cursor outside the letters.
  await at('t-div', 20, 'text');
  await page.mouse.down();
  await at('t-div', 280, 'text');
  await page.mouse.up();
  await at('t-div', 281, 'auto');

  // The page changes under a still mouse.
  await at('t-div', 20, 'text');
  await page.locator('#t-div').evaluate((el) => (el.style.paddingLeft = '150px'));
  await expect.poll(() => cursorOf(page, '#t-div')).toMatch(/auto$/);
  await expect(page.locator('[data-cursor-text]')).toHaveCount(0);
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
