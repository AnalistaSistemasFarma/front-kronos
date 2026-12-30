import type { ReportNotice } from './notice-text';

/**
 * What the browser knows about a message that can be a notice.
 * 'line': the server says that it is a notice, without a text for this person. 'none': a normal message with similar words.
 * 'refused': the session ended, the access went away or the feature is off. The text goes away now and comes back when the server gives it again.
 */
export type NoticeState = 'loading' | 'failed' | 'refused' | 'none' | 'line' | ReportNotice;
export type NoticeAnswer = { notices: ReportNotice[]; known: number[] } | 'refused' | 'failed';

/** A text stays on the screen this long without an answer of the server. */
export const KEEP_MS = 3 * 60_000;

export async function readAnswer(res: Response | null): Promise<NoticeAnswer> {
  if (!res?.ok) return res && [401, 403, 404].includes(res.status) ? 'refused' : 'failed';
  const body = (await res.json().catch(() => null)) as { notices?: unknown; known?: unknown } | null;
  return Array.isArray(body?.notices) && Array.isArray(body.known) ? { notices: body.notices, known: body.known } : 'failed';
}

/** `age`: time since the server last gave this message. */
export function nextState(id: number, before: NoticeState | undefined, answer: NoticeAnswer, age: number): NoticeState {
  if (answer === 'refused') return 'refused';
  if (answer === 'failed') return before === 'refused' || (typeof before === 'object' && age < KEEP_MS) ? before : 'failed';
  return answer.notices.find((n) => n.idMessage === id) ?? (answer.known.includes(id) ? 'line' : 'none');
}

/** A text can end, and a message without an answer can get its text back. */
export const needsRefresh = (state: NoticeState) => state === 'refused' || state === 'failed' || (typeof state === 'object' && state.reports.some((r) => r.text !== null));
