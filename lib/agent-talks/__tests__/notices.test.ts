import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A fake driver, as in store.test.ts: each query gets the first script whose text it contains. It proves the decisions, not the database. */
const db = vi.hoisted(() => ({ scripts: [] as Array<[string, unknown[]]>, log: [] as Array<{ text: string; input: Record<string, unknown> }>, commits: 0, rollbacks: 0, fail: '' }));
vi.mock('../../mssqlPool', () => {
  class Request {
    values: Record<string, unknown> = {};
    input(name: string, _type: unknown, value: unknown) { this.values[name] = value; return this; }
    async query(text: string) {
      if (db.fail && text.includes(db.fail)) throw new Error('down');
      db.log.push({ text, input: this.values });
      const rows = db.scripts.find(([part]) => text.includes(part))?.[1] ?? [];
      return { recordset: rows, recordsets: [rows], rowsAffected: [1] };
    }
  }
  class Transaction { async begin() {} async commit() { db.commits += 1; } async rollback() { db.rollbacks += 1; } }
  const type = () => 'type';
  return {
    sql: { Request, Transaction, Int: 1, BigInt: 1, Bit: 1, MAX: 1, NVarChar: type, VarChar: type, Char: type },
    withMssqlPool: (work: (pool: unknown) => unknown) => work({ request: () => new Request() }),
  };
});
const m = vi.hoisted(() => ({ push: vi.fn(), companies: vi.fn() }));
vi.mock('../../notifications', () => ({ createAndSendNotifications: m.push }));
vi.mock('../../prisma', () => ({ prisma: {}, default: {} }));
vi.mock('../service', () => ({ companiesFor: m.companies }));

import { answeredText, deliveryText, looksLikeNotice, noticeText } from '../notice-text';
import { isNotice, markSeen, noticeIds, noticesOf, sentReports, tellAllReaders, tellReaders } from '../notices';
import { talkSettings } from '../settings';

const settings = (more: Record<string, string> = {}) => talkSettings({ AGENT_TALKS: 'on', AGENT_TALKS_PROTECTED: 'boss', AGENT_TALKS_PEOPLE: 'reader', AGENT_TALKS_REPORTS: 'boss:sender', AGENT_TALKS_REPORT_READERS: 'boss:reader', ...more })!;
const BOSS = { id: 3, code: 'boss', name: 'Boss' };
const READER = { id: 'reader', email: 'reader@example.com' };
const NOW = new Date('2030-01-10T23:00:00Z');
const report = (id: number, more: object = {}) => ({ id: String(id), fromName: 'Asker', person: 'Person One', urgent: 0, ...more });
const script = (part: string, rows: unknown[]) => db.scripts.unshift([part, rows]);
const messages = () => db.log.filter((q) => q.text.includes('INSERT INTO dbo.chat_message'));
const records = () => db.log.filter((q) => q.text.includes('INSERT INTO dbo.agent_talk_report_notice')).map((q) => q.input);
const NEW = "n.kind = 'new') ORDER BY";
const SUMMARY = "n.kind = 'summary') ORDER BY";

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  Object.assign(db, { scripts: [], log: [], commits: 0, rollbacks: 0, fail: '' });
  m.companies.mockResolvedValue(['RYAN']);
  script('OBJECT_ID', [{ id: 1 }]);
  script('sp_getapplock', [{ held: 0 }]);
  script('MAX(c.id) AS idConversation', [{ ...READER, idConversation: 5 }]);
  script('AS work', [{ work: 1 }]);
  script('AS recent FROM dbo.agent_talk_report_notice', [{ recent: 0 }]);
  script(NEW, [report(12)]);
  script('INSERT INTO dbo.chat_message', [{ id: 40 }]);
});

describe('tellReaders', () => {
  it('writes one message of the agent without the text of the report, in one transaction', async () => {
    await tellReaders(BOSS, settings(), NOW);
    expect(messages()).toHaveLength(1);
    expect(messages()[0].input).toEqual({ conversation: 5, agent: 3, body: 'Nuevo reporte de Asker, enviado por Person One. Reporte 12.' });
    expect(messages()[0].text).toContain("N'agent'");
    expect(records()).toEqual([{ ids: '[12]', reader: 'reader', kind: 'new', message: 40 }]);
    expect(db.log.find((q) => q.text.includes('agent_talk_report_reading (') )?.input).toMatchObject({ ids: '[12]', reader: 'reader', kind: 'told' });
    expect(db.commits).toBe(1);
    expect(m.push).not.toHaveBeenCalled();
  });
  it('holds one lock for each agent and reader, and reads the new reports after it', async () => {
    await tellReaders(BOSS, settings(), NOW);
    const at = (part: string) => db.log.findIndex((q) => q.text.includes(part));
    expect(db.log[at('sp_getapplock')].input.name).toBe('agent-talks:notice:3:reader');
    expect(at('sp_getapplock')).toBeLessThan(at(NEW));
  });
  it('takes the urgent ones first, names them in order, and does not ask what the agent told', async () => {
    script(NEW, [report(31, { urgent: 1 }), report(12)]);
    await tellReaders(BOSS, settings(), NOW);
    expect(messages()[0].input.body).toContain('Reportes 12 y 31.');
    const query = db.log.find((q) => q.text.includes(NEW))!.text;
    expect(query).toContain('ORDER BY r.is_urgent DESC, r.id_report');
    expect(query).not.toContain('agent_talk_report_reading');
  });
  it('tells nobody without a valid entry of readers', async () => {
    script('MAX(c.id) AS idConversation', []);
    for (const value of ['', 'boss:reader,', 'boss:a,b,c', 'other:reader']) await tellReaders(BOSS, settings({ AGENT_TALKS_REPORT_READERS: value }), NOW);
    expect(messages()).toHaveLength(0);
    expect(db.log.filter((q) => q.text.includes('MAX(c.id) AS idConversation')).every((q) => q.input.people === '[]')).toBe(true);
  });
  it('waits after a recent notice, and then sends the reports together', async () => {
    script('AS recent FROM dbo.agent_talk_report_notice', [{ recent: 1 }]);
    script(NEW, [report(13), report(14)]);
    script(SUMMARY, [report(12)]);
    await tellReaders(BOSS, settings(), NOW);
    expect(messages()).toHaveLength(0);
    script('AS recent FROM dbo.agent_talk_report_notice', [{ recent: 0 }]);
    script(SUMMARY, []);
    await tellReaders(BOSS, settings(), NOW);
    expect(messages().map((q) => q.input.body)).toEqual(['2 reportes nuevos de Asker. Reportes 13 y 14.']);
  });
  it('does not wait for an urgent report, and its push has a fixed text', async () => {
    script('AS recent FROM dbo.agent_talk_report_notice', [{ recent: 1 }]);
    script(NEW, [report(13), report(14, { urgent: 1 })]);
    await tellReaders(BOSS, settings(), NOW);
    expect(messages()).toHaveLength(1);
    expect(m.push.mock.calls).toEqual([[['reader@example.com'], { title: 'Boss', body: 'Llegó un reporte urgente. Toque para leerlo.', url: '/process/chat/boss', tag: 'agent-talk-report-boss' }, { skipBell: true }]]);
  });
  it('sends a push for every report only with the setting, and a failed push loses nothing', async () => {
    m.push.mockRejectedValue(new Error('no phone'));
    await tellReaders(BOSS, settings({ AGENT_TALKS_REPORT_PUSH: 'all' }), NOW);
    expect(m.push).toHaveBeenCalledTimes(1);
    expect(db.commits).toBe(1);
  });
  it('leaves the report as not told when the message fails, and goes on with the next reader', async () => {
    script('MAX(c.id) AS idConversation', [{ ...READER, idConversation: 5 }, { id: 'second', email: 's@example.com', idConversation: 6 }]);
    db.fail = 'INSERT INTO dbo.agent_talk_report_notice';
    await tellReaders(BOSS, settings(), NOW);
    expect([db.commits, db.rollbacks]).toEqual([0, 2]);
    db.fail = '';
    await tellReaders(BOSS, settings(), NOW);
    expect(records().map((r) => r.reader)).toEqual(['reader', 'second']);
  });
  it('writes the summary of the day after the new reports, without a push', async () => {
    script(NEW, []);
    script(SUMMARY, [report(12), report(13)]);
    await tellReaders(BOSS, settings(), NOW);
    expect(messages()[0].input.body).toBe('Resumen de reportes: 2. Reportes 12 y 13.');
    expect(records()[0]).toMatchObject({ kind: 'summary', ids: '[12,13]' });
    expect(db.log.find((q) => q.text.includes(SUMMARY))?.input.summary).toBe('2030-01-10T22:00:00.000');
    expect(m.push).not.toHaveBeenCalled();
  });
  it('tells nothing to a person without access now, or without new reports', async () => {
    m.companies.mockResolvedValue(null);
    await tellReaders(BOSS, settings(), NOW);
    m.companies.mockResolvedValue(['RYAN']);
    script('AS work', [{ work: 0 }]);
    await tellReaders(BOSS, settings(), NOW);
    expect(messages()).toHaveLength(0);
    expect(db.log.some((q) => q.text.includes('sp_getapplock'))).toBe(false);
  });
  it('works for any agent with its own readers, only by configuration', async () => {
    script('FROM dbo.agent WHERE', [{ id: 8, code: 'other', name: 'Other' }]);
    script('FROM dbo.agent ', [{ id: 8, code: 'other', name: 'Other' }]);
    await tellAllReaders(settings({ AGENT_TALKS_REPORTS: 'asker>other:sender', AGENT_TALKS_REPORT_READERS: 'other:second' }));
    expect(db.log.find((q) => q.text.includes('MAX(c.id) AS idConversation'))?.input).toEqual({ agent: 8, people: '["second"]' });
    expect(messages()[0].input.agent).toBe(8);
  });
});

describe('the line of the answers', () => {
  const answered = [{ id: '21', fromName: 'Asker', topic: 'sales', recent: 0 }, { id: '22', fromName: 'Asker', topic: 'inventory', recent: 0 }];
  beforeEach(() => {
    script('SELECT DISTINCT r.id_to', [{ id: 8 }]);
    script('FROM dbo.agent_profile p JOIN', [READER]);
    script('AS fromName, r.topic,', answered);
  });
  const lines = () => messages().map((q) => String(q.input.body)).filter((body) => body.includes('me preguntó'));
  it('is off by default', async () => {
    await tellAllReaders(settings({ AGENT_TALKS_REPORTS: '' }));
    await tellAllReaders(settings());
    expect(lines()).toEqual([]);
  });
  it('groups the topics and has no question, answer or push', async () => {
    await tellAllReaders(settings({ AGENT_TALKS_REPORTS: '', AGENT_TALKS_ANSWERED_NOTICE: 'on' }));
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toMatch(/^Asker me preguntó por .+ y .+ y le respondí\.$/);
    expect(looksLikeNotice(lines()[0])).toBe(true);
    expect(db.log.find((q) => q.text.includes('INSERT INTO dbo.agent_talk_answer_notice'))?.input).toEqual({ ids: '[21,22]', reader: 'reader', message: 40 });
    expect(m.push).not.toHaveBeenCalled();
    expect(db.log.filter((q) => q.text.includes('agent_talk_request')).some((q) => /r\.(?:question|answer)\b/.test(q.text))).toBe(false);
  });
  it('waits after a recent line', async () => {
    script('AS fromName, r.topic,', answered.map((a) => ({ ...a, recent: 1 })));
    await tellAllReaders(settings({ AGENT_TALKS_REPORTS: '', AGENT_TALKS_ANSWERED_NOTICE: 'on' }));
    expect(messages()).toHaveLength(0);
  });
});

describe('noticesOf and markSeen', () => {
  const row = (more: object = {}) => ({ ...report(12), idMessage: 40, kind: 'new', idTo: 3, to: 'boss', topic: 'other', company: null, text: 'Three lots came.', at: '2030-01-10T15:00:00.000Z', ...more });
  const seen = () => db.log.filter((q) => q.text.includes('SET seen_at'));
  beforeEach(() => script('n.id_message AS idMessage', [row()]));
  it('gives the text to the person that got the notice', async () => {
    expect(await noticesOf(READER, [40], settings())).toEqual([{ idMessage: 40, kind: 'new', reports: [expect.objectContaining({ id: 12, text: 'Three lots came.', hidden: false })] }]);
    const query = db.log.find((q) => q.text.includes('n.id_message AS idMessage'));
    expect(query?.input.reader).toBe('reader');
    expect(query?.text).toContain('c.id_user = @reader');
  });
  it('gives nothing after the person leaves the readers, loses the agent or loses the company', async () => {
    expect(await noticesOf(READER, [40], settings({ AGENT_TALKS_REPORT_READERS: 'boss:another' }))).toEqual([]);
    script('n.id_message AS idMessage', [row({ company: 'FARMA' })]);
    expect(await noticesOf(READER, [40], settings())).toEqual([]);
    m.companies.mockResolvedValue(null);
    script('n.id_message AS idMessage', [row()]);
    expect(await noticesOf(READER, [40], settings())).toEqual([]);
  });
  const chatReadings = () => db.log.filter((q) => q.text.includes('INSERT INTO dbo.agent_talk_report_reading') && q.input.kind === 'chat').map((q) => q.input);
  it('records the reading before the text comes out, and no text comes out without it', async () => {
    await noticesOf(READER, [40], settings());
    expect(chatReadings()).toEqual([{ ids: '[12]', reader: 'reader', kind: 'chat', once: true }]);
    script('n.id_message AS idMessage', [row({ text: null })]);
    await noticesOf(READER, [40], settings());
    expect(chatReadings()).toHaveLength(1);
    script('n.id_message AS idMessage', [row()]);
    db.fail = 'INSERT INTO dbo.agent_talk_report_reading';
    await expect(noticesOf(READER, [40], settings())).rejects.toThrow('down');
  });
  it('knows a notice by its record', async () => {
    script('AS id FROM dbo.agent_talk_report_notice n', [{ id: 40 }]);
    expect(await noticeIds(READER, [40, 41])).toEqual([40]);
    expect(db.log.at(-1)?.input).toEqual({ reader: 'reader', messages: '[40,41]' });
    expect(await noticeIds(READER, [])).toEqual([]);
    const tx = { $queryRaw: vi.fn().mockResolvedValueOnce([{ id: 40 }]).mockResolvedValueOnce([]) };
    expect([await isNotice(tx, 40), await isNotice(tx, 41)]).toEqual([true, false]);
  });
  it('marks each report apart, and nothing outside the notice', async () => {
    script('n.id_message AS idMessage', [row(), row({ id: '13' })]);
    await markSeen(READER, [{ message: 40, report: 13 }, { message: 40, report: 99 }, { message: 41, report: 12 }], settings());
    expect(seen().map((q) => q.input.seen)).toEqual(['[{"m":40,"r":13}]']);
  });
  it('marks as seen only a text that the person can see', async () => {
    await markSeen(READER, [{ message: 40, report: 12 }], settings());
    expect(seen()[0].input).toEqual({ reader: 'reader', seen: '[{"m":40,"r":12}]' });
    expect(seen()[0].text).toContain('n.id_reader = @reader AND n.seen_at IS NULL');
    script('n.id_message AS idMessage', [row({ text: null })]);
    await markSeen(READER, [{ message: 40, report: 12 }], settings());
    script('n.id_message AS idMessage', [row({ text: 'salario de alguien' })]);
    expect((await noticesOf(READER, [40], settings()))[0].reports[0]).toMatchObject({ hidden: true, text: null });
    await markSeen(READER, [{ message: 40, report: 12 }], settings());
    expect(seen()).toHaveLength(1);
  });
});

describe('sentReports', () => {
  const row = (more: object = {}) => ({ id: '9', idMessage: 4, idTo: 3, to: 'boss', toName: 'Boss', topic: 'other', company: null, status: 'received', result: null, at: 'x', late: 0, expired: 0, told: 1, seenAt: null, ...more });
  const state = async (more: object) => { script('AS toName', [row(more)]); return (await sentReports({ person: 'sender', idConversation: 5 }, settings()))[0].state; };
  it('gives each state from the records', async () => {
    expect(await state({})).toBe('told');
    expect(await state({ told: 0 })).toBe('waiting');
    expect(await state({ told: 0, late: 1 })).toBe('late');
    expect(await state({ told: 0, late: 1, expired: 1 })).toBe('expired');
    expect(db.log.find((q) => q.text.includes('AS toName'))?.text).toContain("n.id_report = r.id_report AND n.kind = 'new'");
    expect(await state({ told: 0, company: 'FARMA' })).toBe('no-reader');
    expect(await state({ status: 'refused', result: 'personal-data' })).toBe('personal-data');
    expect(await state({ status: 'refused', result: 'person' })).toBe('refused');
    script('MAX(c.id) AS idConversation', []);
    expect(await state({ told: 0 })).toBe('no-reader');
  });
  it('reads only the reports of this person', async () => {
    await state({});
    expect(db.log.find((q) => q.text.includes('AS toName'))?.input).toEqual({ person: 'sender', value: 5 });
    db.log = [];
    expect(await sentReports({ person: 'nobody', idConversation: 5 }, settings())).toEqual([]);
    expect(db.log).toHaveLength(0);
  });
});

describe('the texts', () => {
  it('names the reports, and a name does not become a format or a link', () => {
    const one = { id: 1, fromName: 'As*ker', person: '[x](http://y)\nz', urgent: true };
    expect(noticeText([one], 'new')).toBe('Reporte urgente de As\\*ker, enviado por \\[x\\](http://y) z. Reporte 1.');
    expect(noticeText([one, { ...one, id: 2, fromName: 'Other', urgent: false }], 'new')).toBe('2 reportes nuevos de As\\*ker y Other, 1 urgente. Reportes 1 y 2.');
    for (const kind of ['new', 'summary'] as const) expect(looksLikeNotice(noticeText([one], kind))).toBe(true);
  });
  it('does not take a normal message for a notice', () => {
    for (const body of ['Nuevo reporte de ventas listo.', 'Hola', 'Ella me preguntó por ventas.']) expect(looksLikeNotice(body)).toBe(false);
  });
  it('says that the operator knows only in that state', () => {
    expect(deliveryText({ toName: 'Boss', state: 'told' }).receipt).toContain('ya le avisó a su operador');
    for (const state of ['waiting', 'late', 'expired', 'no-reader', 'personal-data', 'refused'] as const) expect(deliveryText({ toName: 'Boss', state }).receipt).not.toContain('ya le avisó');
    expect(deliveryText({ toName: 'Boss', state: 'late' }).receipt).not.toContain('No se pudo');
    expect(deliveryText({ toName: 'Boss', state: 'expired' }).receipt).not.toContain('de nuevo');
  });
  it('writes one line for each agent that asked', () => {
    expect(answeredText([{ fromName: 'A', topicLabel: 'Ventas' }, { fromName: 'B', topicLabel: 'Casos' }, { fromName: 'A', topicLabel: 'Ventas' }])).toBe('A me preguntó por Ventas y le respondí.\n\nB me preguntó por Casos y le respondí.');
  });
});
