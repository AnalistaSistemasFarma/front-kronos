import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ calls: [] as string[], bodies: [] as string[], reading: true, checkFails: false, dispatches: [] as object[], agents: [] as object[], updates: [] as Record<string, unknown>[] }));

vi.mock('../../mssqlPool', () => {
  const INFO = { id_dispatch: 1, id_request_general: 5, id_task_request: 9, id_task: 90, id_process_category: 114, id_agent: 2, id_user: 'u', id_conversation: 3, id_company: 7, agent_name: 'Tina', task_name: 'Tarea', process_name: 'Proceso', process_alert_user: null };
  class Request {
    values: Record<string, unknown> = {};
    input(name: string, _type: unknown, value: unknown) {
      this.values[name] = value;
      if (name === 'body') db.bodies.push(String(value));
      return this;
    }
    async query(text: string) {
      if (text.includes('next_attempt_at = @next WHERE')) db.calls.push('retry');
      if (text.includes('next_attempt_at')) db.updates.push(this.values);
      if (text.includes('SELECT d.*')) return { recordset: db.dispatches };
      if (text.includes('AS db_now')) return { recordset: db.agents };
      return { recordset: text.includes('SELECT d.id_dispatch') ? [INFO] : [], rowsAffected: [1] };
    }
  }
  class Transaction {
    begin = async () => undefined;
    commit = async () => undefined;
    rollback = async () => undefined;
  }
  const type = () => undefined;
  return { getPool: async () => ({ request: () => new Request() }), sql: { Request, Transaction, NVarChar: type, DateTime2: type } };
});
vi.mock('../../legalizations/readingTask', () => {
  let failures = 0;
  return {
    collectReadings: async () => undefined,
    countFailure: () => ++failures % 5 === 0,
    finishWithProblem: async () => void db.calls.push('close task'),
    isReadingTask: async () => { if (db.checkFails) throw new Error('timeout'); return db.reading; },
    readingMessage: async () => { throw new Error('SAP is down'); },
  };
});

import { decideAgentActions } from '../rules';
import type { StoredSettings } from '../store';
import { sqlDispatchStore } from '../store';

const settings = { environmentLabel: 'PRUEBAS' } as StoredSettings;
const send = () => sqlDispatchStore.apply({ type: 'send', id: 1, resend: false }, settings);

beforeEach(() => {
  Object.assign(db, { calls: [], bodies: [], reading: true, checkFails: false, dispatches: [], agents: [], updates: [] });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('a message that cannot be prepared', () => {
  it('closes the task after several failures when it is the reading of a legalization', async () => {
    for (let i = 0; i < 4; i++) await send();
    expect(db.calls).toEqual(['retry', 'retry', 'retry', 'retry']);
    await send();
    expect(db.calls).toContain('close task');
    expect(db.bodies).toEqual([]);
  });
  it('sends the usual message of any other task, and never closes it', async () => {
    db.reading = false;
    await send();
    expect(db.calls).toEqual([]);
    expect(db.bodies[0]).toContain('Se activó una tarea asignada a su usuario');
  });
  it('sends the usual message when the task could not be confirmed as a reading', async () => {
    db.checkFails = true;
    for (let i = 0; i < 5; i++) await send();
    expect(db.calls).toEqual(['retry', 'retry', 'retry', 'retry']);
    expect(db.bodies).toHaveLength(1);
  });
});

describe.each([
  ['behind', -2],
  ['ahead of', 2],
])('with the clock of the database 2 minutes %s the app', (_name, skew) => {
  const NOW = new Date('2026-12-22T15:00:00Z');
  const rules = { responseTimeoutMinutes: 30, resendAfterMinutes: 12, quotaFarHours: 4, quotaProbeMinutes: 10 };
  /** Dates by age in seconds: as the app writes them, and as SQL writes them. */
  const app = (age: number) => new Date(NOW.getTime() - age * 1000);
  const base = (age: number) => new Date(app(age).getTime() + skew * 60_000);
  const row = (over: object = {}) => ({
    id_dispatch: 1, id_agent: 2, status: 'pending', reason: null, created_at: base(60), notified_at: null, delivered_at: null, started_at: null,
    last_activity_at: null, attempt_count: 0, next_attempt_at: null, resend_count: 0, quota_reset_at: null, resume_at: null, resumed_at: null,
    attention_at: null, alerted_at: null, request_activity_at: null, response_timeout_minutes: null, ...over,
  });
  const notified = (over: object = {}) => row({ status: 'notified', notified_at: base(60), delivered_at: app(50), ...over });
  const agent = (over: object = {}) => ({ id_agent: 2, db_now: base(0), last_seen_at: base(10), measured_at: null, status_at: null, other_at: null, ...over });
  const decide = async (dispatch: object, state: object = {}) => {
    Object.assign(db, { dispatches: [dispatch], agents: [agent(state)] });
    const [work] = await sqlDispatchStore.loadWork();
    return decideAgentActions(work.open, work.context, rules, new Date());
  };

  beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ['Date'] }));
  afterEach(() => void vi.useRealTimers());

  it('an agent that just asked for messages is online, and a silent one is not', async () => {
    expect(await decide(row())).toEqual([{ type: 'send', id: 1, resend: false }]);
    expect(await decide(row(), { last_seen_at: base(90) })).toMatchObject([{ type: 'defer', reason: 'agent_offline' }]);
  });
  it('the response timeout and the reminder count the real time', async () => {
    expect(await decide(notified({ notified_at: base(11 * 60) }))).toEqual([]);
    expect(await decide(notified({ notified_at: base(12 * 60) }))).toEqual([{ type: 'send', id: 1, resend: true }]);
    expect(await decide(notified({ notified_at: base(29 * 60), resend_count: 1 }))).toEqual([]);
    expect(await decide(notified({ notified_at: base(30 * 60), resend_count: 1 }))).toMatchObject([{ type: 'attention', reason: 'no_response' }]);
  });
  it('only a turn after the notice counts as work', async () => {
    expect(await decide(notified(), { state: 'idle', status_at: app(90) })).toEqual([]);
    expect(await decide(notified(), { state: 'thinking', status_at: app(30) })).toEqual([{ type: 'activity', id: 1, at: app(30) }]);
  });
  it('a recorded step counts once, also when the query takes a little longer', async () => {
    const step = { request_activity_at: base(30) };
    expect(await decide(notified(step))).toEqual([{ type: 'activity', id: 1, at: app(30) }]);
    vi.setSystemTime(NOW.getTime() + 500);
    expect(await decide(notified({ ...step, status: 'in_progress', started_at: app(30), last_activity_at: app(30) }))).toEqual([]);
  });
  it('the next attempt is written with the clock of the app', async () => {
    await send();
    expect(db.updates.at(-1)).toMatchObject({ next: app(-60) });
  });
});
