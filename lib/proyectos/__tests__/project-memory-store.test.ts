import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The store against a small simulated table: it answers the statements of project-memory.ts and keeps the ones that were run. */
type Row = Record<string, unknown> & { id_memory: number; body: string; status: string };
const db = vi.hoisted(() => ({
  rows: [] as Row[], messages: [] as Array<{ id: number; role: string; sent_at: string }>, run: [] as Array<{ text: string; input: Record<string, unknown> }>,
  commits: 0, rollbacks: 0, lock: 0, lost: false,
}));
vi.mock('server-only', () => ({}));
vi.mock('../../mssqlPool', () => {
  class Request {
    input_: Record<string, unknown> = {};
    input(name: string, _type: unknown, value: unknown) {
      this.input_[name] = value;
      return this;
    }
    async query(text: string) {
      const i = this.input_;
      db.run.push({ text, input: i });
      if (text.includes('OBJECT_ID(')) return { recordset: [{ id: 1 }] };
      if (text.includes('sp_getapplock')) return { recordset: [{ result: db.lock }] };
      if (text.includes('OPENJSON')) return { recordset: db.messages };
      if (text.includes('INSERT INTO dbo.chat_project_memory (')) {
        const id = 100 + db.rows.length;
        db.rows.push({ id_memory: id, body: String(i.body), status: 'active' });
        return { recordset: [{ id }], rowsAffected: [1] };
      }
      if (text.includes('UPDATE dbo.chat_project_memory SET')) {
        const row = db.lost ? undefined : db.rows.find((r) => r.id_memory === i.id && (text.includes("status = 'active';") ? r.status === 'active' : !(r.status === 'removed' && r.body === '')));
        if (row) Object.assign(row, text.includes("body = N''") ? { body: '', status: 'removed' } : i.status ? { status: i.status } : { body: i.body });
        // As with SET NOCOUNT ON in the connection: no count, only the rows of OUTPUT.
        return { recordset: row && text.includes('OUTPUT INSERTED.id_memory') ? [{ id_memory: row.id_memory }] : [], rowsAffected: [] };
      }
      if (text.includes('FROM dbo.chat_project_memory m')) return { recordset: db.rows.filter((r) => !text.includes("AND m.status = 'active'") || r.status === 'active').map((r) => ({ ...r })) };
      if (text.includes('SELECT TOP 60')) return { recordset: [{ id: 1, action: 'add', before: null, after: 'Dato: la clave es Azul-2026', who: 'Ana', at: 'x' }] };
      return { recordset: [], rowsAffected: [1] };
    }
  }
  class Transaction {
    async begin() {}
    async commit() { db.commits++; }
    async rollback() { db.rollbacks++; }
  }
  const type = () => 'type';
  const sql = { Request, Transaction, Int: type, VarChar: type, NVarChar: type, DateTime2: type, MAX: 0 };
  return { sql, withMssqlPool: (work: (pool: unknown) => unknown) => work({ request: () => new Request() }) };
});

import { addMemory, applyAgentMemory, correctMemory, eraseMemory, listProjectMemory, memoryHistory } from '../project-memory';
import type { MemoryOperation } from '../project-memory-rules';

const CREATED = '2026-12-26T15:00:00.000Z';
const row = (id: number, body: string, more: Partial<Row> = {}): Row => ({
  id_memory: id, kind: 'decision', body, responsible: null, item_date: '2026-12-26', status: 'active', replaced_by: null, id_conversation: 9, title: 'T', id_message: 1, author: 'Demo', id_agent: 1,
  updated_by: null, updated_at: null, created_at: CREATED, ...more,
});
const input = (body: string) => ({ kind: 'decision' as const, body, responsible: null, date: '2026-12-27' });
const add = (body: string, messageId = 5, replaces: number | null = null): MemoryOperation => ({ op: 'add', messageId, replaces, ...input(body) });
const apply = (...operations: MemoryOperation[]) => applyAgentMemory(7, 9, { id: 1, name: 'Demo' }, operations);
const logs = () => db.run.filter((r) => r.text.includes('INSERT INTO dbo.chat_project_memory_log')).map((r) => r.input.action);

beforeEach(() => {
  Object.assign(db, { rows: [], run: [], commits: 0, rollbacks: 0, lock: 0, lost: false });
  db.messages = [{ id: 5, role: 'user', sent_at: '2026-12-27T15:00:00.000Z' }, { id: 6, role: 'agent', sent_at: '2026-12-27T15:00:00.000Z' }, { id: 4, role: 'user', sent_at: '2026-12-26T14:59:00.000Z' }];
});

describe('people', () => {
  it('a secret or personal data is refused before the database', async () => {
    await expect(addMemory(7, input('La contraseña es Verano2026*'), 'a@b.co')).rejects.toMatchObject({ status: 400 });
    await expect(correctMemory(7, 1, input('El paciente Pedro Quintero requiere letrozol'), 'a@b.co')).rejects.toMatchObject({ status: 400 });
    expect(db.run).toEqual([]);
  });
  it('has the same limit of active items as the agents', async () => {
    db.rows = Array.from({ length: 300 }, (_, i) => row(i + 1, `Dato ${i}`));
    await expect(addMemory(7, input('Se usa el envase de vidrio.'), 'a@b.co')).rejects.toMatchObject({ status: 409 });
    db.rows[0].status = 'removed';
    await addMemory(7, input('Se usa el envase de vidrio.'), 'a@b.co');
    expect(logs()).toEqual(['add']);
  });
  it('a change that touches no row fails and leaves no history line', async () => {
    db.rows = [row(1, 'Se usa el envase de vidrio.')];
    await expect(correctMemory(7, 2, 'removed', 'a@b.co')).rejects.toMatchObject({ status: 404 });
    db.lost = true;
    await expect(correctMemory(7, 1, 'removed', 'a@b.co')).rejects.toMatchObject({ status: 404 });
    await expect(correctMemory(7, 1, input('Se usa el envase de plástico.'), 'a@b.co')).rejects.toMatchObject({ status: 404 });
    expect([logs(), db.commits, db.rollbacks]).toEqual([[], 0, 3]);
  });
  it('waits for its turn in the project, or says so', async () => {
    db.lock = -1;
    await expect(addMemory(7, input('Se usa el envase de vidrio.'), 'a@b.co')).rejects.toMatchObject({ status: 409 });
    expect(db.rollbacks).toBe(1);
  });
});

describe('delete for ever', () => {
  it('clears the item and its history lines, keeps who and when, and the text never comes back', async () => {
    db.rows = [row(1, 'Texto que no debía estar aquí.', { status: 'removed' }), row(2, 'Otro dato.')];
    await eraseMemory(7, 1, 'a@b.co');
    expect(db.rows[0]).toMatchObject({ body: '', status: 'removed' });
    const clean = db.run.find((r) => r.text.includes('SET before_text = NULL'))!;
    expect(clean.text).toContain('after_text = NULL WHERE id_project = @project AND id_memory = @id');
    expect(clean.text).toContain('replaced_by = @id');
    expect(db.run.at(-1)!.input).toMatchObject({ memory: 1, action: 'erased', before: null, after: null, who: 'a@b.co' });
    expect((await listProjectMemory(7, true)).map((m) => m.id)).toEqual([2]);
    await expect(eraseMemory(7, 1, 'a@b.co')).rejects.toMatchObject({ status: 404 });
  });
  it('an agent does not learn it again from the same message', async () => {
    db.rows = [row(1, '', { status: 'removed', id_message: 5 })];
    expect(await apply(add('Texto que no debía estar aquí.'))).toMatchObject({ added: 0, skipped: 1 });
  });
  it('old secrets leave masked in the list and in the history', async () => {
    db.rows = [row(1, 'La clave es Azul-2026')];
    expect(JSON.stringify([await listProjectMemory(7), await memoryHistory(7)])).not.toContain('Azul-2026');
  });
});

describe('agents', () => {
  it('leaves out secrets and personal data, and keeps the rest of the batch', async () => {
    expect(await apply(add('La contraseña es Verano2026*'), add('Pedro Quintero identificado con 1020456789'), add('Se usa el envase de vidrio.'))).toMatchObject({ added: 1, skipped: 2 });
    expect(JSON.stringify(db.run)).not.toContain('Verano2026');
  });
  it('says why it left out each item, without its text', async () => {
    db.rows = [row(1, 'El informe se entrega el viernes.', { id_agent: null, id_message: null }), row(2, 'Se usa el envase de vidrio.')];
    const { refused, skipped } = await apply(
      add('La contraseña es Verano2026*'), add('Pedro Quintero identificado con 1020456789'), add('Se usa el envase de vidrio.'), add('Se cambia el color.', 99), add('El comité es el martes.'),
      { op: 'resolve', id: 50, messageId: 5 }, { op: 'resolve', id: 1, messageId: 6 },
    );
    expect(skipped).toBe(6);
    expect(refused.map((r) => [r.index, r.messageId])).toEqual([[0, 5], [1, 5], [2, 5], [3, 99], [5, 5], [6, 6]]);
    ['contraseña', 'Ley 1581', 'Ya está en la memoria', 'mensaje de origen', 'ya no está vigente', 'Una persona escribió'].forEach((text, i) => expect(refused[i].reason).toContain(text));
    expect(JSON.stringify(refused)).not.toMatch(/Verano2026|Quintero|1020456789/);
  });
  it('a full memory is a reason too', async () => {
    db.rows = Array.from({ length: 300 }, (_, i) => row(i + 1, `Dato ${i}`));
    expect((await apply(add('Se usa el envase de vidrio.'))).refused).toMatchObject([{ index: 0, reason: expect.stringContaining('300') }]);
  });
  it('the same fact twice in one batch enters once, and two amounts are two facts', async () => {
    expect(await apply(add('Se usa el envase de vidrio.'), add('se usa el envase de VIDRIO'))).toMatchObject({ added: 1, skipped: 1 });
    expect(await apply(add('El proveedor entrega en 10 días'), add('El proveedor entrega en 20 días'))).toMatchObject({ added: 2, skipped: 0 });
  });
  it('one item is replaced or resolved once in a batch', async () => {
    db.rows = [row(1, 'El informe se entrega el viernes.')];
    expect(await apply(add('El informe se entrega el lunes.', 5, 1), { op: 'resolve', id: 1, messageId: 5 })).toMatchObject({ added: 1, replaced: 1, resolved: 0, skipped: 1 });
  });
  it('the words of a person change only with a later message of a person', async () => {
    const fromPerson = { id_agent: null, id_message: null };
    db.rows = [row(1, 'El informe se entrega el viernes.', fromPerson)];
    expect(await apply(add('El informe se entrega el lunes.', 6, 1))).toMatchObject({ added: 0, skipped: 1 });
    expect(await apply(add('El informe se entrega el lunes.', 4, 1))).toMatchObject({ added: 0, skipped: 1 });
    expect(await apply({ op: 'resolve', id: 1, messageId: 6 })).toMatchObject({ resolved: 0, skipped: 1 });
    expect(await apply(add('El informe se entrega el lunes.', 5, 1))).toMatchObject({ added: 1, replaced: 1 });
  });
});
