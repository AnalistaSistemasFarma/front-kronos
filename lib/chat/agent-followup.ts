/**
 * ONE NOTIFICATION PER AGENT TURN (2026-12-04).
 *
 * Nicolás Rivera (SynerLink conversation 1, messages 47272/47274) asked that agents narrate their
 * work with real chat bubbles («Voy a revisar…», then the answer) and split long answers into 2–4
 * short messages on a phone. Each bubble is a normal agent message; without this rule every one of
 * them would buzz the phone and add one to the unread badge.
 *
 * Rule (simple on purpose, decided on the server for every bridge and runtime alike):
 *   an agent message is a FOLLOW-UP when the previous non-system message of the conversation is
 *   from the SAME agent (nobody else wrote in between: same turn) and is at most
 *   FOLLOWUP_WINDOW_MS old.
 * A follow-up sends no push and is not counted as unread (chat_message.is_followup = 1). It is
 * still shown, delivered and read like any message.
 *
 * Why relative to the previous message and not to the first of the turn: the final answer of a
 * long task (minutes after «Voy a revisar…») DOES deserve its own notification; quick bubbles in
 * a row do not. The window is measured from the previous agent message, so a chain of quick
 * bubbles stays silent and an answer that arrives later notifies again.
 */

/** Two minutes: covers split answers and early progress bubbles; a later answer notifies again. */
export const FOLLOWUP_WINDOW_MS = 2 * 60 * 1000;

export interface PreviousMessageInfo {
  role: string;
  id_agent_author: number | null;
  created_at: Date;
}

export function isAgentFollowup(
  previous: PreviousMessageInfo | null | undefined,
  idAgent: number,
  now: Date,
  windowMs: number = FOLLOWUP_WINDOW_MS
): boolean {
  if (!previous) return false;
  if (previous.role !== 'agent' || previous.id_agent_author !== idAgent) return false;
  const elapsed = now.getTime() - previous.created_at.getTime();
  return elapsed >= 0 && elapsed <= windowMs;
}

/**
 * Prisma filter for «not a follow-up». Written as an OR on purpose: `NOT { is_followup: true }`
 * becomes `NOT (is_followup = 1)` in SQL, which is UNKNOWN for NULL and would drop every normal
 * (NULL) message from the count.
 */
export const NOT_FOLLOWUP_WHERE = { OR: [{ is_followup: null }, { is_followup: false }] };
