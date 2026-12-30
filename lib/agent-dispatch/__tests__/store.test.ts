import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ calls: [] as string[], bodies: [] as string[], reading: true, checkFails: false }));

vi.mock('../../mssqlPool', () => {
  const INFO = { id_dispatch: 1, id_request_general: 5, id_task_request: 9, id_task: 90, id_process_category: 114, id_agent: 2, id_user: 'u', id_conversation: 3, id_company: 7, agent_name: 'Tina', task_name: 'Tarea', process_name: 'Proceso', process_alert_user: null };
  class Request {
    input(name: string, _type: unknown, value: unknown) {
      if (name === 'body') db.bodies.push(String(value));
      return this;
    }
    async query(text: string) {
      if (text.includes('DATEADD(MINUTE, 1')) db.calls.push('retry');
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

import type { StoredSettings } from '../store';
import { sqlDispatchStore } from '../store';

const settings = { environmentLabel: 'PRUEBAS' } as StoredSettings;
const send = () => sqlDispatchStore.apply({ type: 'send', id: 1, resend: false }, settings);

beforeEach(() => {
  Object.assign(db, { calls: [], bodies: [], reading: true, checkFails: false });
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
