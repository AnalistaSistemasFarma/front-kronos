/** Load of the older messages of a thread ("load previous" button). Pure logic, no React. */
import { isAbortError } from './client';

/** `fetch` rejects with a TypeError when the network fails; the text changes with the browser. */
function isNetworkFailure(err: unknown): boolean {
  return err instanceof TypeError || isAbortError(err);
}

export interface OlderMessagesHandlers<T> {
  /** Resolves to null when the response is not 2xx. */
  request: () => Promise<T | null>;
  /** False once the person opened another thread: the outcome no longer matters. */
  isCurrent: () => boolean;
  /** Only runs with a valid page, so a failure keeps the cursor and the messages. */
  onPage: (page: T) => void;
  setLoading: (loading: boolean) => void;
  setFailed: (failed: boolean) => void;
}

/**
 * Network failures and non-2xx responses only turn on `failed`, so the person can retry.
 * Any other error also turns it on, but is thrown again: it is a bug and must be reported.
 */
export async function loadOlderPage<T>({
  request,
  isCurrent,
  onPage,
  setLoading,
  setFailed,
}: OlderMessagesHandlers<T>): Promise<void> {
  setLoading(true);
  setFailed(false);
  try {
    // Only the request is covered: a TypeError inside `onPage` is a bug, not the network.
    const page = await request().catch((err: unknown) => {
      if (isNetworkFailure(err)) return null;
      throw err;
    });
    if (!isCurrent()) return;
    if (page) onPage(page);
    else setFailed(true);
  } catch (err) {
    if (isCurrent()) setFailed(true);
    throw err;
  } finally {
    if (isCurrent()) setLoading(false);
  }
}
