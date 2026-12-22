import { describe, expect, it } from 'vitest';
import {
  backoffMs,
  decideAgentActions,
  quotaBlock,
  resumeJitterMs,
  type AgentContext,
  type AgentQuota,
  type OpenDispatch,
} from '../rules';

const T0 = new Date('2026-12-22T15:00:00Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const settings = { responseTimeoutMinutes: 30, resendAfterMinutes: 12, quotaFarHours: 4, quotaProbeMinutes: 10 };

const dispatch = (over: Partial<OpenDispatch> = {}): OpenDispatch => ({
  id: 1,
  status: 'pending',
  reason: null,
  createdAt: T0,
  notifiedAt: null,
  deliveredAt: null,
  startedAt: null,
  lastActivityAt: null,
  attemptCount: 0,
  nextAttemptAt: null,
  resendCount: 0,
  quotaResetAt: null,
  resumeAt: null,
  resumedAt: null,
  attentionAt: null,
  alertedAt: null,
  requestActivityAt: null,
  responseTimeoutMinutes: null,
  ...over,
});
const online = (now: Date, over: Partial<AgentContext> = {}): AgentContext => ({
  lastSeenAt: now,
  quota: null,
  conversation: null,
  elsewhere: null,
  ...over,
});
const quota = (over: Partial<AgentQuota>): AgentQuota => ({
  utilization5h: 10,
  reset5h: at(60),
  utilization7d: 10,
  reset7d: at(5000),
  overage: 'rejected',
  measuredAt: T0,
  ...over,
});
const decide = (open: OpenDispatch[], ctx: AgentContext, now: Date) => decideAgentActions(open, ctx, settings, now);

describe('quotaBlock', () => {
  it('uses the later reset when both windows are full', () => {
    expect(quotaBlock(quota({ utilization5h: 100, utilization7d: 100 }), T0)).toEqual({ exhausted: true, resetAt: at(5000) });
  });
  it('stops blocking once the reset passed, even with an old measurement', () => {
    expect(quotaBlock(quota({ utilization5h: 100 }), at(61)).exhausted).toBe(false);
  });
  it('reports an unknown reset', () => {
    expect(quotaBlock(quota({ utilization5h: 100, reset5h: null }), T0)).toEqual({ exhausted: true, resetAt: null });
  });
  it('does not block below 100 %, without data, or when overage is allowed', () => {
    expect(quotaBlock(quota({ utilization5h: 99.9 }), T0).exhausted).toBe(false);
    expect(quotaBlock(null, T0).exhausted).toBe(false);
    expect(quotaBlock(quota({ utilization5h: 100, overage: 'allowed' }), T0).exhausted).toBe(false);
  });
});

describe('delivery', () => {
  it('sends the oldest one only', () => {
    const open = [dispatch({ id: 2, createdAt: at(1) }), dispatch({ id: 1 })];
    expect(decide(open, online(at(2)), at(2))).toEqual([{ type: 'send', id: 1, resend: false }]);
  });
  it('holds the next one while the first is in progress', () => {
    const open = [dispatch({ status: 'notified', notifiedAt: at(1), deliveredAt: at(1) }), dispatch({ id: 2 })];
    expect(decide(open, online(at(2)), at(2))).toEqual([]);
  });
  it('keeps it queued with growing backoff while the agent is off', () => {
    const [action] = decide([dispatch({ attemptCount: 2 })], online(T0, { lastSeenAt: at(-5) }), T0);
    expect(action).toEqual({ type: 'defer', id: 1, reason: 'agent_offline', nextAttemptAt: new Date(T0.getTime() + 40_000) });
    expect([0, 1, 2, 3, 4, 50].map((n) => backoffMs(n) / 1000)).toEqual([10, 20, 40, 80, 120, 120]);
  });
  it('waits while the agent talks with a person, but ignores a dead indicator', () => {
    const busy = (updatedAt: Date) => online(at(20), { elsewhere: { busy: true, updatedAt } });
    expect(decide([dispatch({ createdAt: at(19) })], busy(at(19)), at(20))[0]).toMatchObject({ type: 'defer', reason: 'agent_busy' });
    expect(decide([dispatch({ createdAt: at(19) })], busy(at(5)), at(20))[0]).toMatchObject({ type: 'send' });
  });
  it('alerts once when the agent stays off for the whole timeout', () => {
    const open = [dispatch(), dispatch({ id: 2 })];
    const actions = decide(open, online(at(31), { lastSeenAt: null }), at(31));
    expect(actions).toEqual([
      { type: 'attention', id: 1, reason: 'agent_offline', alert: true },
      { type: 'attention', id: 2, reason: 'agent_offline', alert: false },
    ]);
  });
  it('queues it again when the agent comes back', () => {
    const d = dispatch({ status: 'needs_attention', reason: 'agent_offline', attentionAt: at(30) });
    expect(decide([d], online(at(40)), at(40))).toEqual([{ type: 'requeue', id: 1 }]);
  });
});

describe('progress and supervision', () => {
  const notified = dispatch({ status: 'notified', notifiedAt: at(1), deliveredAt: at(1) });
  it('does not count the arrival mark of the connector as work', () => {
    const ctx = online(at(2), { conversation: { state: 'thinking', label: '🕒 Su mensaje llegó', updatedAt: at(1.1) } });
    expect(decide([notified], ctx, at(2))).toEqual([]);
  });
  it('sees the start of the turn and the steps recorded on the request', () => {
    const ctx = online(at(2), { conversation: { state: 'tool', label: 'x', updatedAt: at(1.5) } });
    expect(decide([notified], ctx, at(2))).toEqual([{ type: 'activity', id: 1, at: at(1.5) }]);
    expect(decide([{ ...notified, requestActivityAt: at(1.8) }], online(at(2)), at(2))).toEqual([{ type: 'activity', id: 1, at: at(1.8) }]);
  });
  it('re-sends once if there is no activity anywhere, then asks for attention', () => {
    expect(decide([notified], online(at(14)), at(14))).toEqual([{ type: 'send', id: 1, resend: true }]);
    expect(decide([{ ...notified, resendCount: 1 }], online(at(20)), at(20))).toEqual([]);
    expect(decide([{ ...notified, resendCount: 1 }], online(at(31)), at(31))).toEqual([
      { type: 'attention', id: 1, reason: 'no_response', alert: true },
    ]);
  });
  it('does not re-send while the message is undelivered or the agent works elsewhere', () => {
    expect(decide([{ ...notified, deliveredAt: null }], online(at(14)), at(14))).toEqual([]);
    expect(decide([notified], online(at(14), { elsewhere: { busy: true, updatedAt: at(13) } }), at(14))).toEqual([]);
  });
  it('asks for attention when the turn ended and the task is still open', () => {
    const d = dispatch({ status: 'in_progress', notifiedAt: at(1), deliveredAt: at(1), startedAt: at(2), lastActivityAt: at(5) });
    const ctx = (now: Date) => online(now, { conversation: { state: 'idle', label: null, updatedAt: at(5) } });
    expect(decide([d], ctx(at(8)), at(8))).toEqual([]);
    expect(decide([d], ctx(at(11)), at(11))).toEqual([{ type: 'attention', id: 1, reason: 'left_open', alert: true }]);
  });
  it('a task left open is not revived by the turn of another task, only by its own request', () => {
    const left = dispatch({ status: 'needs_attention', reason: 'left_open', notifiedAt: at(1), startedAt: at(2), attentionAt: at(9) });
    const ctx = online(at(20), { conversation: { state: 'idle', label: null, updatedAt: at(19) } });
    expect(decide([left], ctx, at(20))).toEqual([]);
    expect(decide([left, dispatch({ id: 2, createdAt: at(19.5) })], ctx, at(20))).toEqual([{ type: 'send', id: 2, resend: false }]);
    expect(decide([{ ...left, requestActivityAt: at(18) }], ctx, at(20))).toEqual([{ type: 'activity', id: 1, at: at(18) }]);
  });
  it('sends nothing more to a silent agent', () => {
    const silent = { ...notified, status: 'needs_attention' as const, reason: 'no_response', attentionAt: at(31), alertedAt: at(31) };
    expect(decide([silent, dispatch({ id: 2, createdAt: at(32) })], online(at(33)), at(33))).toEqual([]);
  });
  it('uses the timeout of the process', () => {
    const d = { ...notified, resendCount: 1, responseTimeoutMinutes: 5 };
    expect(decide([d], online(at(7)), at(7))[0]).toMatchObject({ type: 'attention', reason: 'no_response' });
  });
});

describe('quota', () => {
  it('waits until the renewal plus a small spread', () => {
    const [a] = decide([dispatch()], online(T0, { quota: quota({ utilization5h: 100 }) }), T0);
    expect(a).toEqual({ type: 'wait_quota', id: 1, resetAt: at(60), resumeAt: new Date(at(60).getTime() + resumeJitterMs(1)), alert: false });
    expect(resumeJitterMs(1)).toBeGreaterThanOrEqual(30_000);
    expect(resumeJitterMs(12345)).toBeLessThan(120_000);
  });
  it('alerts at once, one time per agent, when the renewal is far away', () => {
    const ctx = online(T0, { quota: quota({ utilization7d: 100 }) });
    const actions = decide([dispatch(), dispatch({ id: 2 })], ctx, T0);
    expect(actions.map((a) => a.type === 'wait_quota' && a.alert)).toEqual([true, false]);
  });
  it('checks again later when the renewal time is unknown, and resumes when quota is back', () => {
    const full = quota({ utilization5h: 100, reset5h: null });
    expect(decide([dispatch()], online(T0, { quota: full }), T0)[0]).toMatchObject({ resetAt: null, resumeAt: at(10) });
    const waiting = dispatch({ status: 'waiting_quota', resumeAt: at(10) });
    expect(decide([waiting], online(at(5), { quota: full }), at(5))).toEqual([]);
    expect(decide([waiting], online(at(10), { quota: full }), at(10))[0]).toMatchObject({ type: 'wait_quota', resumeAt: at(20) });
    expect(decide([waiting], online(at(5), { quota: quota({}) }), at(5))).toEqual([{ type: 'resume', id: 1 }]);
  });
  it('respects the spread after a known renewal', () => {
    const w = dispatch({ status: 'waiting_quota', quotaResetAt: at(60), resumeAt: at(61) });
    const ctx = online(at(60.5), { quota: quota({ utilization5h: 100 }) });
    expect(decide([w], ctx, at(60.5))).toEqual([]);
    expect(decide([w], ctx, at(61))).toEqual([{ type: 'resume', id: 1 }]);
  });
  it('turns a turn cut by the limit into a wait, not into a failure', () => {
    const cut = dispatch({ status: 'needs_attention', reason: 'left_open', notifiedAt: at(1), startedAt: at(2), attentionAt: at(9) });
    const full = (now: Date) => online(now, { quota: quota({ utilization5h: 100 }) });
    expect(decide([cut], full(at(10)), at(10))[0]).toMatchObject({ type: 'wait_quota' });
    // Much later the limit has nothing to do with it: a person still has to look at the task.
    expect(decide([cut], full(at(30)), at(30))).toEqual([]);
  });
  it('re-sends 3 minutes after the renewal if the interrupted turn did not continue', () => {
    const d = dispatch({ status: 'notified', notifiedAt: at(1), deliveredAt: at(1), startedAt: at(2), lastActivityAt: at(3), resumedAt: at(61) });
    const ctx = (now: Date) => online(now, { conversation: { state: 'idle', label: null, updatedAt: at(3) } });
    expect(decide([d], ctx(at(63)), at(63))).toEqual([]);
    expect(decide([d], ctx(at(64)), at(64))).toEqual([{ type: 'send', id: 1, resend: true }]);
  });
});
