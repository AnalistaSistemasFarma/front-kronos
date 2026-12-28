import { expect, test, type Page } from '@playwright/test';
import { REMOTO, SECRET, capturar, sesion, simularChat } from './chat-simulado'; // english-check-ignore: legacy test helper

/**
 * Meeting recording in the background (2026-12-23). Real MediaRecorder, AudioContext and microphone API
 * of Chromium with its fake audio device; only the server is simulated. Checks that the recording
 * survives another conversation and another section, with chunks that never skip a number, and that a
 * source without sound is reported.
 */

test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  permissions: ['microphone'],
});

const COMPANIES = [{ idCompany: 3, companyName: 'ONE LATAM PHARMA', isPrimary: true }];
const agent = (idAgent: number, code: string, displayName: string) => ({
  idAgent, code, displayName, sortOrder: idAgent, handle: `@${code}_bot`, avatarUrl: null, avatarVersion: null, description: null, companies: COMPANIES, busy: false,
});
const AGENTS = [agent(1, 'horus', 'Orus'), agent(7, 'duo', 'Duo')];
const conversation = (id: number, a: (typeof AGENTS)[number]) => {
  const at = new Date(Date.now() - 300_000).toISOString();
  return {
    id, kind: 'direct', title: null, createdAt: at, updatedAt: at, lastMessageAt: at, archived: false, agent: a,
    lastMessage: { id: id * 10, role: 'agent', preview: 'Listo', createdAt: at }, unreadCount: 0,
    agentStatus: { state: 'idle', label: null, updatedAt: at }, agentStatuses: [],
  };
};
const CONVERSATIONS = [conversation(101, AGENTS[0]), conversation(102, AGENTS[1])];

async function mockServer(page: Page) {
  await simularChat(page);
  await page.route('**/api/chat/access', (r) =>
    r.fulfill({ json: { canUseChat: true, canBroadcast: false, canCreateGroups: false, canMessagePeople: false, companies: COMPANIES, agents: AGENTS } })
  );
  await page.route('**/api/chat/conversations', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { conversations: CONVERSATIONS } });
    const duo = /duo|\b7\b/.test(r.request().postData() ?? '');
    return r.fulfill({ json: { conversation: CONVERSATIONS[duo ? 1 : 0] } });
  });
  await page.route(/\/api\/chat\/conversations\/\d+$/, (r) =>
    r.fulfill({ json: { conversation: CONVERSATIONS.find((c) => r.request().url().endsWith(`/${c.id}`)) ?? CONVERSATIONS[0] } })
  );

  const server = { chunks: [] as string[], calls: [] as string[], created: null as null | { conversationId: number; title: string }, status: 'recording', durationMs: 0 };
  await page.route(/\/api\/meeting-recordings/, (r) => {
    const url = new URL(r.request().url());
    const method = r.request().method();
    const recording = { id: 9, title: 'Comité de prueba', status: server.status, statusLabel: '', startedAt: new Date().toISOString(), endedAt: null, durationMs: null, chunkCount: 0, totalBytes: 0, withMeetingAudio: false, error: null, mine: true, dismissed: false, summaryPosted: false, idMessageSummary: null, transcript: null };
    if (method === 'PUT') {
      server.chunks.push(`${url.searchParams.get('segment')}-${url.searchParams.get('seq')}`);
      return r.fulfill({ json: { ok: true, duplicate: false } });
    }
    if (method === 'POST' && url.pathname === '/api/meeting-recordings') {
      server.created = r.request().postDataJSON();
      return r.fulfill({ status: 201, json: { recording } });
    }
    if (method !== 'GET') {
      server.calls.push(`${method} ${url.pathname}`);
      if (url.pathname.endsWith('/finish')) {
        server.status = 'pending';
        server.durationMs = r.request().postDataJSON().durationMs;
      }
      return r.fulfill({ json: { recording } });
    }
    const here = Number(url.searchParams.get('conversationId')) === server.created?.conversationId;
    return r.fulfill({ json: { recordings: here ? [recording] : [] } });
  });
  // Same recorder, shorter pieces: the test does not wait 30 s for each chunk.
  await page.addInitScript(() => {
    const start = MediaRecorder.prototype.start;
    MediaRecorder.prototype.start = function (this: MediaRecorder) {
      return start.call(this, 1000);
    };
  });
  return server;
}

async function record(page: Page) {
  await page.goto('/process/chat?agent=horus');
  await page.getByTestId('meeting-recorder-open').click();
  await page.getByPlaceholder('Nombre de la reunión (opcional)').fill('Comité de prueba');
  await page.getByTestId('meeting-recorder-informed').check();
  await page.getByTestId('meeting-recorder-start').click();
  await expect(page.getByTestId('meeting-recording-banner')).toBeVisible();
}

const consecutive = (chunks: string[]) => expect(chunks).toEqual(chunks.map((_, i) => `0-${i}`));
const seconds = (text: string) => text.split(':').reduce((total, part) => total * 60 + Number(part), 0);

test.describe('Chat · meeting recording in the background', () => {
  test.skip(!SECRET || REMOTO, 'Needs NEXTAUTH_SECRET of the local server (CI) to sign the test session.');
  test.use({ viewport: { width: 1440, height: 900 } });
  test.setTimeout(120_000);
  test.beforeEach(async ({ context, baseURL }) => {
    await sesion(context, baseURL!);
  });

  test('it goes on through another conversation and another section, and only stops when asked', async ({ page }) => {
    const server = await mockServer(page);
    await record(page);
    const bar = page.getByTestId('meeting-recorder-bar');
    await expect(bar).toHaveCount(0);
    await expect.poll(() => server.chunks.length).toBeGreaterThan(1);

    // Another conversation.
    await page.getByRole('button', { name: 'Abrir el chat con Duo' }).first().click();
    await expect(bar).toContainText('Comité de prueba');
    await expect(bar).toContainText('Grabando');
    await expect(page.getByTestId('meeting-recording-banner')).toHaveCount(0);
    await capturar(page, 'recorder-1-other-conversation');
    const inConversation = server.chunks.length;
    await expect.poll(() => server.chunks.length).toBeGreaterThan(inConversation + 2);

    // A second recording is refused with the reason.
    await page.getByTestId('meeting-recorder-open').click();
    await page.getByTestId('meeting-recorder-informed').check();
    await page.getByTestId('meeting-recorder-start').click();
    await expect(page.getByTestId('meeting-recorder-message')).toContainText('Ya hay una grabación en curso en otra conversación: Comité de prueba');

    // Another section: the chat is gone, the recording is not.
    await page.getByRole('banner').getByRole('button', { name: 'Procesos', exact: true }).click();
    await expect(page).toHaveURL(/\/process(\?|$)/);
    await expect(bar).toBeVisible();
    const inSection = server.chunks.length;
    await expect.poll(() => server.chunks.length).toBeGreaterThan(inSection + 2);
    await capturar(page, 'recorder-2-other-section');

    // Pause and resume from the bar; discarding asks first.
    await bar.getByRole('button', { name: 'Pausar' }).click();
    await expect(bar).toContainText('Grabación en pausa');
    const paused = await bar.getByTestId('meeting-recorder-timer').textContent();
    await page.waitForTimeout(2_500);
    expect(await bar.getByTestId('meeting-recorder-timer').textContent()).toBe(paused);
    await bar.getByRole('button', { name: 'Reanudar' }).click();
    await expect(bar).toContainText('Grabando');
    await bar.getByRole('button', { name: 'Descartar' }).click();
    await page.getByRole('dialog', { name: 'Descartar grabación' }).getByRole('button', { name: 'Seguir grabando' }).click();
    expect(server.calls).toEqual([]);

    // Back to its conversation: inline panel, no bar.
    await bar.getByRole('button', { name: 'Volver a la conversación' }).click();
    await expect(page.getByTestId('meeting-recording-banner')).toBeVisible();
    await expect(bar).toHaveCount(0);
    const shown = seconds((await page.getByTestId('meeting-recorder-timer').textContent())!);
    await page.getByTestId('meeting-recorder-stop').click();
    await expect.poll(() => server.calls).toContain('POST /api/meeting-recordings/9/finish');
    expect(server.created?.conversationId).toBe(101);
    consecutive(server.chunks);
    // One piece per recorded second: nothing was lost on the way.
    expect(server.chunks.length).toBeGreaterThanOrEqual(shown - 1);
    expect(Math.abs(server.durationMs / 1000 - shown)).toBeLessThan(3);
  });

  test('voice note while recording: both keep working', async ({ page }) => {
    const server = await mockServer(page);
    await record(page);
    await page.getByTestId('chat-nota-voz-grabar').click();
    await page.waitForTimeout(2_000);
    await page.getByRole('button', { name: /Descartar la nota|Cancelar|Descartar nota/ }).first().click();
    const before = server.chunks.length;
    await expect.poll(() => server.chunks.length).toBeGreaterThan(before + 2);
    await expect(page.getByTestId('meeting-recorder-warning')).toHaveCount(0);
    consecutive(server.chunks);
  });

  test('a silent microphone is reported with its name and can be changed without a cut', async ({ page }) => {
    const server = await mockServer(page);
    await page.addInitScript(() => {
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        if (constraints && typeof constraints.audio === 'object' && constraints.audio.deviceId) return real(constraints);
        return new AudioContext().createMediaStreamDestination().stream;
      };
    });
    await record(page);
    const warning = page.getByTestId('meeting-recorder-warning');
    await expect(warning).toContainText('El micrófono no capta sonido', { timeout: 15_000 });
    await capturar(page, 'recorder-3-silent-panel');
    await page.getByRole('banner').getByRole('button', { name: 'Procesos', exact: true }).click();
    const bar = page.getByTestId('meeting-recorder-bar');
    await expect(bar.getByTestId('meeting-recorder-warning')).toContainText('El micrófono no capta sonido');
    await capturar(page, 'recorder-4-silent-bar');
    await bar.getByTestId('meeting-recorder-change-mic').click();
    await page.getByRole('menuitem', { name: /Fake.*Audio Input/ }).first().click();
    await expect(warning).toHaveCount(0);
    const before = server.chunks.length;
    await expect.poll(() => server.chunks.length).toBeGreaterThan(before + 2);
    consecutive(server.chunks);
  });

  test('a reload asks first and offers to continue, without counting the time away', async ({ page }) => {
    const server = await mockServer(page);
    await page.route(/\/api\/meeting-recordings\/9\/resume$/, (r) => r.fulfill({ json: { recording: { startedAt: new Date(Date.now() - 600_000).toISOString() }, segment: 1, recordedMs: 0 } }));
    await record(page);
    await expect.poll(() => server.chunks.length).toBeGreaterThan(3);
    page.once('dialog', (d) => void d.accept());
    await page.reload();
    await page.getByTestId('meeting-recorder-interrupted').getByRole('button', { name: 'Continuar grabando' }).click();
    await expect(page.getByTestId('meeting-recording-banner')).toBeVisible();
    expect(seconds((await page.getByTestId('meeting-recorder-timer').textContent())!)).toBeLessThan(20);
    await expect.poll(() => server.chunks.filter((c) => c.startsWith('1-')).length).toBeGreaterThan(1);
  });
});

test.describe('Chat · meeting recording bar on a phone', () => {
  test.skip(!SECRET || REMOTO, 'Needs NEXTAUTH_SECRET of the local server (CI) to sign the test session.');
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('it fits the screen and stays above the composer', async ({ page, context, baseURL }) => {
    test.setTimeout(120_000);
    await sesion(context, baseURL!);
    await mockServer(page);
    await record(page);
    const bar = page.getByTestId('meeting-recorder-bar');
    await expect(bar).toHaveCount(0);
    await page.getByRole('button', { name: /^Volver/ }).first().click();
    await expect(bar).toBeVisible();
    await capturar(page, 'recorder-5-phone-list');
    await page.getByRole('tab', { name: /^Agentes/ }).click();
    await page.getByRole('button', { name: 'Abrir el chat con Duo' }).first().click();
    await expect(page.getByTestId('chat-composer-pill')).toBeVisible();
    await page.waitForTimeout(1_000);
    const box = (await bar.boundingBox())!;
    const composer = (await page.locator('.chat-thread__composer').first().boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(composer.y);
    for (const name of ['Pausar', 'Detener', 'Descartar', 'Volver a la conversación']) {
      expect((await bar.getByRole('button', { name }).boundingBox())!.height).toBeGreaterThanOrEqual(40);
    }
    await capturar(page, 'recorder-6-phone-conversation');
  });
});
