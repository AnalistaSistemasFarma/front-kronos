import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, capturar, hilo, sesion, simularChat } from './chat-simulado'; // english-check-ignore: legacy test helper

/**
 * Chat · recorded meetings above the composer (2026-12-22, msg 60099). Signed session, chat and
 * recordings answered with `page.route`; the fake server keeps the state, so a reload proves that the
 * screen reads it from there.
 */

type Rec = { id: number; title: string; status: string; mine: boolean; dismissed: boolean };

const LABELS: Record<string, string> = { recording: 'Grabando', pending: 'Pendiente de transcribir', transcribing: 'Transcribiendo', ready: 'Listo', error: 'Error' };

async function mockRecordings(page: Page, state: Rec[]) {
  const calls: string[] = [];
  const dto = (r: Rec) => ({
    ...r,
    statusLabel: LABELS[r.status],
    startedAt: '2026-12-21T15:00:00.000Z',
    endedAt: null,
    durationMs: r.status === 'recording' ? null : 1_860_000,
    chunkCount: 3,
    totalBytes: 1000,
    withMeetingAudio: false,
    error: null,
    summaryPosted: true,
    idMessageSummary: 1,
    transcript: null,
  });
  await page.route(/\/api\/meeting-recordings/, (r) => {
    const url = new URL(r.request().url());
    const method = r.request().method();
    const id = Number(/recordings\/(\d+)/.exec(url.pathname)?.[1] ?? 0);
    if (method !== 'GET') calls.push(`${method} ${url.pathname}`);
    const rec = state.find((x) => x.id === id);
    if (url.pathname.endsWith('/dismissal') && rec) {
      rec.dismissed = method === 'PUT';
      return r.fulfill({ json: { dismissed: rec.dismissed } });
    }
    if (method === 'DELETE' && rec) {
      state.splice(state.indexOf(rec), 1);
      return r.fulfill({ json: { recording: dto(rec) } });
    }
    if (rec) return r.fulfill({ json: { recording: { ...dto(rec), transcript: { text: 'Hola', segments: [{ start: 0, end: 2, text: 'Buenos días a todos.' }], model: null } } } });
    return r.fulfill({ json: { recordings: state.map(dto) } });
  });
  return calls;
}

const meeting = (id: number, title: string, extra: Partial<Rec> = {}): Rec => ({ id, title, status: 'ready', mine: true, dismissed: false, ...extra });
const three = () => [
  meeting(3, 'Comité de compras de diciembre con proveedores y planta'),
  meeting(2, 'Seguimiento SST'),
  meeting(1, 'Cierre contable', { mine: false }),
];

const SIZES = [
  { name: 'desktop', viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
  { name: 'phone', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
];

for (const { name, ...use } of SIZES) {
  test.describe(`Chat · meetings · ${name}`, () => {
    test.skip(!SECRET || REMOTO, 'Needs NEXTAUTH_SECRET of the local server (CI) to sign the test session.');
    test.use(use);
    test.beforeEach(async ({ context, baseURL }) => {
      await sesion(context, baseURL!);
    });

    for (const dark of [false, true]) {
      test(`several meetings are one line; remove, show again and delete (${dark ? 'dark' : 'light'})`, async ({ page }) => {
        const state = three();
        await page.addInitScript((theme) => localStorage.setItem('theme', theme), dark ? 'dark' : 'light');
        await simularChat(page, { oscuro: dark });
        const calls = await mockRecordings(page, state);
        await page.goto('/process/chat?agent=horus');
        const bar = page.getByTestId('meeting-bar');
        await expect(bar).toContainText('3 reuniones');
        const tag = `${name}-${dark ? 'dark' : 'light'}`;
        await expect(page.locator('html')).toHaveAttribute('data-theme', dark ? 'dark' : 'light');
        await capturar(page, `${tag}-1-collapsed`);
        const box = (await page.getByTestId('meeting-recorder').boundingBox())!;
        expect(box.height).toBeLessThanOrEqual(34);

        await page.getByTestId('meeting-bar-open').click();
        const list = page.getByRole('dialog', { name: 'Reuniones de esta conversación' });
        await expect(list.getByRole('listitem')).toHaveCount(3);
        await capturar(page, `${tag}-2-list`);
        // Only who recorded sees «Borrar».
        await expect(list.getByRole('button', { name: 'Borrar: Cierre contable' })).toHaveCount(0);

        await list.getByRole('button', { name: 'Borrar: Seguimiento SST' }).click();
        const confirm = page.getByRole('dialog', { name: 'Borrar reunión' });
        await expect(confirm).toContainText('todas las personas');
        await capturar(page, `${tag}-3-confirm`);
        expect(calls).toEqual([]);
        await confirm.getByRole('button', { name: 'Borrar reunión' }).click();
        await expect(list.getByRole('listitem')).toHaveCount(2);
        expect(calls).toEqual(['DELETE /api/meeting-recordings/2']);
        await page.keyboard.press('Escape');

        // One tap removes them from this chat; the reload reads it from the server.
        await page.getByRole('button', { name: 'Quitar del chat las 2 reuniones' }).click();
        await expect(bar).toHaveCount(0);
        await expect(page.getByTestId('meeting-list-open')).toBeFocused();
        await page.reload();
        await expect(page.getByTestId('meeting-list-open')).toBeVisible();
        await expect(bar).toHaveCount(0);
        await capturar(page, `${tag}-4-removed`);

        await page.getByTestId('meeting-list-open').click();
        await list.getByRole('button', { name: /^Mostrar en el chat: Comité/ }).click();
        await expect(list.getByRole('button', { name: /^Quitar del chat: Comité/ })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(bar).toContainText('Comité de compras');
        await capturar(page, `${tag}-5-single`);
        await page.getByTestId('meeting-recording-view').click();
        await expect(page.getByRole('dialog', { name: /^Transcripción/ })).toContainText('Buenos días a todos.');
      });
    }

    test('a live recording is always visible and cannot be removed or deleted; a processing one explains why', async ({ page }) => {
      await simularChat(page);
      await mockRecordings(page, [
        meeting(5, 'Reunión en vivo', { status: 'recording', dismissed: true }),
        meeting(4, 'Reunión en proceso', { status: 'transcribing' }),
        meeting(3, 'Reunión lista', { dismissed: true }),
      ]);
      await page.goto('/process/chat?agent=horus');
      const live = page.getByTestId('meeting-live-5');
      await expect(live).toContainText('Grabando ahora');
      await expect(live.getByRole('button')).toHaveCount(0);
      await expect(page.getByTestId('meeting-bar')).toContainText('Transcribiendo');
      await capturar(page, `${name}-light-6-live`);

      await page.getByRole('button', { name: 'Quitar del chat: Reunión en proceso' }).click();
      await expect(page.getByTestId('meeting-bar')).toHaveCount(0);
      await expect(live).toBeVisible();

      await page.getByTestId('meeting-list-open').click();
      await expect(page.getByTestId('meeting-item-5')).toContainText('No se puede borrar mientras se está grabando');
      await expect(page.getByTestId('meeting-item-5').getByRole('button')).toHaveCount(0);
      await expect(page.getByTestId('meeting-item-4')).toContainText('No se puede borrar mientras se transcribe');
      await expect(page.getByRole('button', { name: /^Borrar: Reunión en proceso/ })).toHaveCount(0);
      await capturar(page, `${name}-light-7-list-blocked`);
    });

    test('without meetings there is only the record button', async ({ page }) => {
      await simularChat(page);
      await mockRecordings(page, []);
      await page.goto('/process/chat?agent=horus');
      await expect(hilo(page).getByTestId('meeting-recorder-open')).toBeVisible();
      await expect(page.getByTestId('meeting-list-open')).toHaveCount(0);
      await expect(page.getByTestId('meeting-bar')).toHaveCount(0);
    });
  });
}
