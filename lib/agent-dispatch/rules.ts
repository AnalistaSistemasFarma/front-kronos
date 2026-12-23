/**
 * Agent task dispatch: pure decision rules (no database, no clock).
 *
 * A dispatch tells an AI agent that a workflow task assigned to its user became active. This
 * module decides, for ONE agent, what to do with its open dispatches. store.ts reads the state and
 * applies the actions; job.ts runs the loop. All state lives in SQL, so a restart changes nothing.
 */

export type DispatchStatus =
  | 'pending'
  | 'notified'
  | 'in_progress'
  | 'waiting_quota'
  | 'needs_attention'
  | 'completed'
  | 'cancelled';

export type AttentionReason =
  | 'agent_offline'
  | 'no_response'
  | 'left_open'
  | 'loop_limit'
  | 'human_only';

export interface DispatchSettings {
  responseTimeoutMinutes: number;
  resendAfterMinutes: number;
  quotaFarHours: number;
  quotaProbeMinutes: number;
}

export interface OpenDispatch {
  id: number;
  status: DispatchStatus;
  reason: string | null;
  createdAt: Date;
  notifiedAt: Date | null;
  /** The agent's connector picked the message up. */
  deliveredAt: Date | null;
  startedAt: Date | null;
  lastActivityAt: Date | null;
  attemptCount: number;
  nextAttemptAt: Date | null;
  resendCount: number;
  quotaResetAt: Date | null;
  resumeAt: Date | null;
  resumedAt: Date | null;
  attentionAt: Date | null;
  alertedAt: Date | null;
  /** Last step the agent recorded on this request (workflow_execution_log). */
  requestActivityAt: Date | null;
  /** Per-process override. */
  responseTimeoutMinutes: number | null;
}

export interface AgentQuota {
  utilization5h: number | null;
  reset5h: Date | null;
  utilization7d: number | null;
  reset7d: Date | null;
  overage: string | null;
  measuredAt: Date;
}

export interface AgentContext {
  lastSeenAt: Date | null;
  quota: AgentQuota | null;
  /** Activity indicator of the dedicated conversation. */
  conversation: { state: string; label: string | null; updatedAt: Date } | null;
  /** Newest indicator change of the agent in any OTHER conversation, and whether it is busy there. */
  elsewhere: { busy: boolean; updatedAt: Date } | null;
}

export type DispatchAction =
  | { type: 'send'; id: number; resend: boolean }
  | { type: 'defer'; id: number; reason: 'agent_offline' | 'agent_busy'; nextAttemptAt: Date }
  | { type: 'activity'; id: number; at: Date }
  | { type: 'wait_quota'; id: number; resetAt: Date | null; resumeAt: Date; alert: boolean }
  | { type: 'resume'; id: number }
  | { type: 'requeue'; id: number }
  | { type: 'attention'; id: number; reason: AttentionReason; alert: boolean };

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** The connector long-polls for 25 s and backs off 5 s after an error. */
export const ONLINE_WINDOW_MS = 75 * SECOND;
/** A busy indicator older than this belongs to a dead turn. */
export const BUSY_STALE_MS = 10 * MINUTE;
/**
 * Time after the end of a turn before an open task counts as "left open". Longer than the quota
 * meter interval (5 min): a turn cut by the usage limit also ends, and the meter tells them apart.
 */
export const LEFT_OPEN_GRACE_MS = 6 * MINUTE;
/** After a quota renewal the client continues by itself; if it does not, the dispatch is re-sent. */
export const RESEND_AFTER_RENEWAL_MS = 3 * MINUTE;
/** A limit measured this soon after a turn ended is what cut the turn; later it is unrelated. */
export const QUOTA_LAG_MS = 10 * MINUTE;
export const MAX_RESENDS = 1;
const BACKOFF_FIRST_MS = 10 * SECOND;
const BACKOFF_MAX_MS = 120 * SECOND;
const RESUME_JITTER_MIN_MS = 30 * SECOND;
const RESUME_JITTER_SPAN_MS = 90 * SECOND;
/** The connector itself sets this label on arrival; the session has not started yet. */
const ARRIVAL_LABEL_MARK = '🕒';

export function backoffMs(attempt: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** Math.min(Math.max(attempt, 0), 10));
}

/** Small spread after the renewal, stable per dispatch so a restart keeps the same time. */
export function resumeJitterMs(id: number): number {
  return RESUME_JITTER_MIN_MS + ((id * 7919) % RESUME_JITTER_SPAN_MS);
}

/**
 * Quota of the agent's own account. A window at 100 % blocks until its reset; with both windows
 * full, the later reset counts. A full window whose reset already passed no longer blocks.
 */
export function quotaBlock(quota: AgentQuota | null, now: Date): { exhausted: boolean; resetAt: Date | null } {
  const free = { exhausted: false, resetAt: null };
  if (!quota || quota.overage === 'allowed') return free;
  let exhausted = false;
  let unknown = false;
  let resetAt: Date | null = null;
  for (const [used, reset] of [
    [quota.utilization5h, quota.reset5h],
    [quota.utilization7d, quota.reset7d],
  ] as const) {
    if (used == null || used < 100) continue;
    if (reset && reset <= now) continue;
    exhausted = true;
    if (!reset) unknown = true;
    else if (!resetAt || reset > resetAt) resetAt = reset;
  }
  return exhausted ? { exhausted, resetAt: unknown ? null : resetAt } : free;
}

export function isOnline(ctx: AgentContext, now: Date): boolean {
  return ctx.lastSeenAt != null && now.getTime() - ctx.lastSeenAt.getTime() <= ONLINE_WINDOW_MS;
}

function latest(...dates: Array<Date | null | undefined>): Date | null {
  let out: Date | null = null;
  for (const d of dates) if (d && (!out || d > out)) out = d;
  return out;
}

const since = (from: Date, now: Date) => now.getTime() - from.getTime();
const plus = (from: Date, ms: number) => new Date(from.getTime() + ms);

/** Real work seen for a dispatch after it was notified, or null. */
function activityOf(d: OpenDispatch, ctx: AgentContext, ownsConversation: boolean): Date | null {
  if (!d.notifiedAt) return null;
  const seen: Date[] = [];
  if (d.requestActivityAt && d.requestActivityAt > d.notifiedAt) seen.push(d.requestActivityAt);
  const conv = ctx.conversation;
  if (ownsConversation && conv && conv.updatedAt > d.notifiedAt && !conv.label?.startsWith(ARRIVAL_LABEL_MARK)) {
    seen.push(conv.updatedAt);
  }
  return latest(...seen);
}

/** Decides the actions for the open dispatches of one agent. At most one action per dispatch. */
export function decideAgentActions(
  open: OpenDispatch[],
  ctx: AgentContext,
  settings: DispatchSettings,
  now: Date
): DispatchAction[] {
  const actions: DispatchAction[] = [];
  const list = [...open].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id);
  const block = quotaBlock(ctx.quota, now);
  const online = isOnline(ctx, now);
  const busyElsewhere = Boolean(ctx.elsewhere?.busy && since(ctx.elsewhere.updatedAt, now) < BUSY_STALE_MS);

  // The dedicated conversation is shared: its indicator belongs to the dispatch notified last.
  const owner = list
    .filter((d) => d.notifiedAt)
    .sort((a, b) => b.notifiedAt!.getTime() - a.notifiedAt!.getTime() || b.id - a.id)[0];

  let farAlertSent = list.some((d) => d.status === 'waiting_quota' && d.alertedAt != null);
  let slotTaken = false;
  const pending: OpenDispatch[] = [];

  const waitQuota = (d: OpenDispatch) => {
    const far = block.resetAt != null && since(now, block.resetAt) > settings.quotaFarHours * 60 * MINUTE;
    const alert = far && !farAlertSent && !d.alertedAt;
    if (alert) farAlertSent = true;
    actions.push({
      type: 'wait_quota',
      id: d.id,
      resetAt: block.resetAt,
      resumeAt: block.resetAt
        ? plus(block.resetAt, resumeJitterMs(d.id))
        : plus(now, settings.quotaProbeMinutes * MINUTE),
      alert,
    });
  };

  for (const d of list) {
    const timeoutMs = (d.responseTimeoutMinutes ?? settings.responseTimeoutMinutes) * MINUTE;
    // A task left open frees the turn: later movement of the conversation belongs to other tasks,
    // so only a step recorded on its own request brings it back.
    const activity = activityOf(d, ctx, owner?.id === d.id && d.reason !== 'left_open');

    if (d.status === 'needs_attention') {
      if (d.reason === 'loop_limit' || d.reason === 'human_only') continue;
      if (d.notifiedAt) {
        if (d.reason === 'left_open' && block.exhausted && d.attentionAt && since(d.attentionAt, now) < QUOTA_LAG_MS) {
          slotTaken = true;
          waitQuota(d);
        } else if (activity && d.attentionAt && activity > d.attentionAt) {
          actions.push({ type: 'activity', id: d.id, at: activity });
          slotTaken = true;
        } else if (d.reason === 'no_response') {
          // A silent agent gets nothing else until it shows life again.
          const life = latest(ctx.conversation?.updatedAt, ctx.elsewhere?.updatedAt);
          if (!life || !d.attentionAt || life <= d.attentionAt) slotTaken = true;
        }
      } else if (online && !block.exhausted) {
        actions.push({ type: 'requeue', id: d.id });
      }
      continue;
    }

    if (d.status === 'waiting_quota') {
      if (d.notifiedAt) slotTaken = true;
      if (block.exhausted) {
        const sameReset = (d.quotaResetAt?.getTime() ?? null) === (block.resetAt?.getTime() ?? null);
        const probeDue = block.resetAt == null && (!d.resumeAt || d.resumeAt <= now);
        if (!sameReset || probeDue) waitQuota(d);
      } else {
        const renewed = d.quotaResetAt != null && d.quotaResetAt <= now;
        if (!renewed || !d.resumeAt || d.resumeAt <= now) actions.push({ type: 'resume', id: d.id });
      }
      continue;
    }

    if (d.status === 'pending') {
      if (block.exhausted) waitQuota(d);
      else pending.push(d);
      continue;
    }

    // notified | in_progress
    slotTaken = true;
    if (block.exhausted && !(activity && ctx.quota && activity > ctx.quota.measuredAt)) {
      waitQuota(d);
      continue;
    }
    const conv = ctx.conversation;
    const startedAt = d.startedAt ?? activity;
    const turnEnded = Boolean(
      owner?.id === d.id && conv && startedAt && conv.state === 'idle' && conv.updatedAt >= startedAt
    );
    if (turnEnded && since(conv!.updatedAt, now) >= LEFT_OPEN_GRACE_MS && (!d.resumedAt || conv!.updatedAt > d.resumedAt)) {
      actions.push({ type: 'attention', id: d.id, reason: 'left_open', alert: !d.alertedAt });
      continue;
    }
    if (activity && (!d.lastActivityAt || activity > d.lastActivityAt)) {
      actions.push({ type: 'activity', id: d.id, at: activity });
      continue;
    }
    const idle = since(latest(d.notifiedAt, d.lastActivityAt, d.resumedAt)!, now);
    if (idle >= timeoutMs) {
      actions.push({ type: 'attention', id: d.id, reason: 'no_response', alert: !d.alertedAt });
      continue;
    }
    const resendMs = d.resumedAt && (!d.lastActivityAt || d.resumedAt > d.lastActivityAt)
      ? RESEND_AFTER_RENEWAL_MS
      : settings.resendAfterMinutes * MINUTE;
    const quietElsewhere = !ctx.elsewhere || since(ctx.elsewhere.updatedAt, now) >= resendMs;
    // Only when the first message was picked up: an undelivered one still waits in the inbox.
    if (idle >= resendMs && d.resendCount < MAX_RESENDS && d.deliveredAt && online && quietElsewhere) {
      actions.push({ type: 'send', id: d.id, resend: true });
    }
  }

  // One dispatch at a time, oldest first.
  if (!slotTaken) {
    let offlineAlertSent = list.some((d) => d.reason === 'agent_offline' && d.alertedAt != null);
    for (const d of pending) {
      const timeoutMs = (d.responseTimeoutMinutes ?? settings.responseTimeoutMinutes) * MINUTE;
      if (online && !busyElsewhere) {
        if (!d.nextAttemptAt || d.nextAttemptAt <= now) actions.push({ type: 'send', id: d.id, resend: false });
        break;
      }
      if (since(latest(d.createdAt, d.resumedAt)!, now) >= timeoutMs) {
        actions.push({ type: 'attention', id: d.id, reason: 'agent_offline', alert: !offlineAlertSent });
        offlineAlertSent = true;
        continue;
      }
      if (!d.nextAttemptAt || d.nextAttemptAt <= now) {
        actions.push({
          type: 'defer',
          id: d.id,
          reason: online ? 'agent_busy' : 'agent_offline',
          nextAttemptAt: plus(now, backoffMs(d.attemptCount)),
        });
      }
      break;
    }
  }
  return actions;
}
