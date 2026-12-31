/**
 * Saves the appearance of the person, one change at a time and in the order they were made, so the
 * last choice wins even when the network answers in another order. Each save sends only what
 * changed: a later one never carries a value that was refused before.
 */
export type AppearanceFields = Partial<Record<'themePalette' | 'colorScheme' | 'uiFont', string>>;
export type SaveResult = { ok: true } | { ok: false; error: string | null };

/** A save without an answer must not hold the next ones forever. */
const TIMEOUT_MS = 20_000;

let line: Promise<unknown> = Promise.resolve();
let queued = 0;
let pendingRefresh: (() => Promise<unknown>) | null = null;

/** While this is true, a session read before the last choice is older than what the person sees. */
export const isSavingAppearance = () => queued > 0;

async function send(fields: AppearanceFields): Promise<SaveResult> {
  try {
    const body = new FormData();
    for (const [name, value] of Object.entries(fields)) body.append(name, value);
    const response = await fetch('/api/profile', { method: 'PUT', body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.ok) return { ok: true };
    const answer = await response.json().catch(() => null);
    return { ok: false, error: typeof answer?.error === 'string' ? answer.error : null };
  } catch {
    return { ok: false, error: null };
  }
}

/**
 * `refresh` reads the session again. It runs once, after the last save in line: an earlier read
 * would bring back a value the person already replaced.
 */
export function saveAppearance(fields: AppearanceFields, refresh?: () => Promise<unknown>): Promise<SaveResult> {
  queued += 1;
  const job = line.then(async () => {
    const result = await send(fields);
    queued -= 1;
    if (result.ok && refresh) pendingRefresh = refresh;
    if (queued === 0 && pendingRefresh) {
      const run = pendingRefresh;
      pendingRefresh = null;
      await run().catch(() => undefined);
    }
    return result;
  });
  line = job;
  return job;
}
