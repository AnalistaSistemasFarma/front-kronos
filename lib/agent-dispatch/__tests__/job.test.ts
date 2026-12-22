import { describe, expect, it } from 'vitest';
import { runDispatchRound } from '../job';
import type { AgentContext, AgentQuota, DispatchAction, OpenDispatch } from '../rules';
import type { AgentWork, DispatchStore, PushAlert, StoredSettings } from '../store';

/** In-memory database: it survives a "restart" (a new owner over the same data), like SQL does. */
class MemoryDb implements DispatchStore {
  now = new Date('2026-12-22T15:00:00Z');
  settings: StoredSettings = {
    enabled: true,
    environmentLabel: 'PRUEBAS',
    responseTimeoutMinutes: 30,
    resendAfterMinutes: 12,
    quotaFarHours: 4,
    quotaProbeMinutes: 10,
    settleSeconds: 0,
    maxPerRequestDay: 3,
    maxPerAgentHour: 30,
    alertUserId: 'u',
    alertPrefix: 'Prueba',
    alertDailyLimit: 2,
  };
  tasks: Array<{ id: number; request: number; open: boolean; approval?: boolean }> = [];
  rows: Array<OpenDispatch & { task: number; request: number; closed: boolean }> = [];
  messages: Array<{ dispatch: number; resend: boolean; at: Date }> = [];
  lease: { owner: string; until: number } | null = null;
  botOn = true;
  quota: AgentQuota | null = null;
  conversation: AgentContext['conversation'] = null;

  advance(seconds: number) {
    this.now = new Date(this.now.getTime() + seconds * 1000);
  }
  async readSettings() {
    return this.settings;
  }
  async acquireLease(owner: string, seconds: number) {
    if (this.lease && this.lease.owner !== owner && this.lease.until > this.now.getTime()) return false;
    this.lease = { owner, until: this.now.getTime() + seconds * 1000 };
    return true;
  }
  async syncClosures() {
    let n = 0;
    for (const r of this.rows) {
      if (r.closed || this.tasks.find((t) => t.id === r.task)!.open) continue;
      r.closed = true;
      r.status = 'completed';
      n += 1;
    }
    return n;
  }
  private alert(row: OpenDispatch): PushAlert | null {
    if (this.rows.filter((r) => r.alertedAt).length >= this.settings.alertDailyLimit!) return null;
    row.alertedAt = this.now;
    return { email: 'x', payload: { title: 'Prueba', body: String(row.reason), url: '' } };
  }
  async enqueue(s: StoredSettings) {
    const alerts: PushAlert[] = [];
    let created = 0;
    for (const t of this.tasks) {
      if (!t.open || this.rows.some((r) => r.task === t.id && !r.closed)) continue;
      const reason = t.approval
        ? 'human_only'
        : this.rows.filter((r) => r.request === t.request).length >= s.maxPerRequestDay
          ? 'loop_limit'
          : null;
      const row = {
        id: this.rows.length + 1, task: t.id, request: t.request, closed: false,
        status: reason ? ('needs_attention' as const) : ('pending' as const), reason,
        createdAt: this.now, notifiedAt: null, deliveredAt: null, startedAt: null, lastActivityAt: null, attemptCount: 0,
        nextAttemptAt: null, resendCount: 0, quotaResetAt: null, resumeAt: null, resumedAt: null,
        attentionAt: reason ? this.now : null, alertedAt: null, requestActivityAt: null, responseTimeoutMinutes: null,
      };
      this.rows.push(row);
      created += 1;
      const alert = reason ? this.alert(row) : null;
      if (alert) alerts.push(alert);
    }
    return { created, alerts };
  }
  async loadWork(): Promise<AgentWork[]> {
    const open = this.rows.filter((r) => !r.closed).map((r) => ({ ...r }));
    const lastSeenAt = this.botOn ? this.now : new Date(0);
    return open.length ? [{ idAgent: 11, open, context: { lastSeenAt, quota: this.quota, conversation: this.conversation, elsewhere: null } }] : [];
  }
  async apply(a: DispatchAction): Promise<PushAlert | null> {
    const d = this.rows.find((r) => r.id === a.id)!;
    switch (a.type) {
      case 'send':
        if (!a.resend && d.status !== 'pending') return null;
        this.messages.push({ dispatch: d.id, resend: a.resend, at: this.now });
        if (a.resend) d.resendCount += 1;
        else Object.assign(d, { status: 'notified', notifiedAt: this.now });
        d.deliveredAt = this.now;
        return null;
      case 'defer':
        Object.assign(d, { attemptCount: d.attemptCount + 1, nextAttemptAt: a.nextAttemptAt });
        return null;
      case 'activity':
        Object.assign(d, { status: 'in_progress', startedAt: d.startedAt ?? a.at, lastActivityAt: a.at });
        return null;
      case 'wait_quota':
        Object.assign(d, { status: 'waiting_quota', quotaResetAt: a.resetAt, resumeAt: a.resumeAt });
        return a.alert ? this.alert(d) : null;
      case 'resume':
        Object.assign(d, { status: d.notifiedAt ? 'notified' : 'pending', resumedAt: this.now, quotaResetAt: null, resumeAt: null, resendCount: 0 });
        return null;
      case 'requeue':
        Object.assign(d, { status: 'pending', reason: null, nextAttemptAt: null });
        return null;
      case 'attention':
        Object.assign(d, { status: 'needs_attention', reason: a.reason, attentionAt: this.now });
        return a.alert ? this.alert(d) : null;
    }
  }
}

const pushed: PushAlert[] = [];
async function run(db: MemoryDb, seconds: number, owner = 'A', step = 3) {
  for (let s = 0; s < seconds; s += step) {
    await runDispatchRound(db, owner, async (a) => pushed.push(a), () => db.now);
    db.advance(step);
  }
}
const open = (db: MemoryDb, id: number, request = 1, approval = false) => db.tasks.push({ id, request, open: true, approval });
const close = (db: MemoryDb, id: number) => (db.tasks.find((t) => t.id === id)!.open = false);

describe('dispatch loop', () => {
  it('notifies on the first round and never twice for the same activation', async () => {
    const db = new MemoryDb();
    open(db, 1);
    await run(db, 600);
    expect(db.messages).toHaveLength(1);
    expect(db.rows).toHaveLength(1);
  });

  it('a returned task is a new activation', async () => {
    const db = new MemoryDb();
    open(db, 1);
    await run(db, 6);
    close(db, 1);
    await run(db, 6);
    db.tasks[0].open = true;
    await run(db, 6);
    expect(db.messages.map((m) => m.dispatch)).toEqual([1, 2]);
  });

  it('agent off: stays queued and is delivered once when it comes back', async () => {
    const db = new MemoryDb();
    db.botOn = false;
    open(db, 1);
    await run(db, 300);
    expect(db.messages).toHaveLength(0);
    expect(db.rows[0].attemptCount).toBeLessThan(8);
    db.botOn = true;
    await run(db, 130);
    expect(db.messages).toHaveLength(1);
  });

  it('restart: a new process waits for the lease, continues, and sends nothing again', async () => {
    const db = new MemoryDb();
    open(db, 1);
    await run(db, 6, 'A');
    await run(db, 9, 'B');
    expect(db.lease!.owner).toBe('A');
    await run(db, 60, 'B');
    expect(db.lease!.owner).toBe('B');
    expect(db.messages).toHaveLength(1);
  });

  it('quota exhausted: waits, survives a restart, and resumes by age after the renewal', async () => {
    const db = new MemoryDb();
    const reset = new Date(db.now.getTime() + 20 * 60_000);
    db.quota = { utilization5h: 100, reset5h: reset, utilization7d: 40, reset7d: new Date(reset.getTime() + 1e9), overage: 'rejected', measuredAt: db.now };
    open(db, 1, 1);
    await run(db, 6, 'A');
    open(db, 2, 2);
    await run(db, 6, 'A');
    expect(db.rows.map((r) => r.status)).toEqual(['waiting_quota', 'waiting_quota']);
    await run(db, 18 * 60, 'B');
    expect(db.messages).toHaveLength(0);
    await run(db, 5 * 60, 'B');
    expect(db.messages.map((m) => m.dispatch)).toEqual([1]);
    expect(db.messages[0].at.getTime()).toBeGreaterThanOrEqual(reset.getTime() + 30_000);
    close(db, 1);
    await run(db, 6, 'B');
    expect(db.messages.map((m) => m.dispatch)).toEqual([1, 2]);
  });

  it('loop protection stops a request that keeps activating the agent', async () => {
    const db = new MemoryDb();
    open(db, 1);
    for (let i = 0; i < 6; i++) {
      await run(db, 6);
      close(db, 1);
      await run(db, 6);
      db.tasks[0].open = true;
    }
    await run(db, 6);
    expect(db.messages).toHaveLength(3);
    expect(db.rows.at(-1)!.reason).toBe('loop_limit');
    expect(db.rows.filter((r) => r.alertedAt).length).toBeLessThanOrEqual(2);
  });

  it('never sends an approval to the agent', async () => {
    const db = new MemoryDb();
    open(db, 1, 1, true);
    await run(db, 60);
    expect(db.messages).toHaveLength(0);
    expect(db.rows[0].reason).toBe('human_only');
  });

  it('does nothing when the switch is off or the tables are missing', async () => {
    const db = new MemoryDb();
    open(db, 1);
    db.settings.enabled = false;
    await run(db, 30);
    db.readSettings = async () => null as never;
    await run(db, 30);
    expect(db.rows).toHaveLength(0);
  });
});
