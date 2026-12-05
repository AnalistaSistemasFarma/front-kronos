/**
 * CONSECUTIVE BUBBLES OF THE SAME AUTHOR READ AS ONE SEQUENCE (2026-12-04).
 *
 * Agents now narrate their work with short chat messages («Voy a revisar…», then the answer, or a
 * long answer split in 2–4 messages on a phone). Each one with its own avatar and name looked like
 * separate interruptions. Like a phone messenger, consecutive messages of the same author within
 * GROUP_GAP_MS are drawn as a group: the name only on the first, the avatar only on the last, a
 * tight gap and softer inner corners.
 *
 * Pure function so it can be tested without React.
 */

export type GroupPosition = 'single' | 'first' | 'middle' | 'last';

/** Five minutes: a pause longer than that starts a new group. */
export const GROUP_GAP_MS = 5 * 60 * 1000;

export interface GroupableMessage {
  role: string;
  createdAt: string;
  author?: { kind: string; id: string | number } | null;
  /** Edit/delete notice: drawn as a system line, never grouped. */
  noticeFor?: unknown;
}

/** Who wrote it, as a comparable key; null = never grouped (system lines). */
export function groupAuthorKey(message: GroupableMessage): string | null {
  if (message.role === 'system' || message.noticeFor !== undefined) return null;
  if (message.author) return `${message.author.kind}:${message.author.id}`;
  // Direct thread without author payload: the role alone tells person from agent.
  return `role:${message.role}`;
}

function sameGroup(a: GroupableMessage, b: GroupableMessage, gapMs: number): boolean {
  const ka = groupAuthorKey(a);
  if (ka === null || ka !== groupAuthorKey(b)) return false;
  const ta = Date.parse(a.createdAt);
  const tb = Date.parse(b.createdAt);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return true;
  return Math.abs(tb - ta) <= gapMs;
}

/**
 * Position of each message inside its group, in the same order as `messages`.
 * `isBreak(i)` marks messages drawn in a special way (e.g. an email action card) that must not
 * join a group.
 */
export function groupPositions(
  messages: GroupableMessage[],
  options: { gapMs?: number; isBreak?: (index: number) => boolean } = {}
): GroupPosition[] {
  const gapMs = options.gapMs ?? GROUP_GAP_MS;
  const isBreak = options.isBreak ?? (() => false);
  const joins = (i: number) =>
    i > 0 && !isBreak(i) && !isBreak(i - 1) && sameGroup(messages[i - 1], messages[i], gapMs);

  return messages.map((_, i) => {
    const withPrev = joins(i);
    const withNext = i + 1 < messages.length && joins(i + 1);
    if (withPrev && withNext) return 'middle';
    if (withPrev) return 'last';
    if (withNext) return 'first';
    return 'single';
  });
}
