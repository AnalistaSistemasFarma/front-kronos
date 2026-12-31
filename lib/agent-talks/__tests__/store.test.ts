import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A fake driver: each query gets the first script whose text it contains. It proves the decisions, not the behavior of the database. */
const db = vi.hoisted(() => ({ scripts: [] as Array<[string, unknown]>, log: [] as Array<{ text: string; input: Record<string, unknown> }>, commits: 0, rollbacks: 0, affected: (_text: string): number => 1 }));
vi.mock('../../mssqlPool', () => {
  class Request {
    values: Record<string, unknown> = {};
    input(name: string, _type: unknown, value: unknown) { this.values[name] = value; return this; }
    async query(text: string) {
      db.log.push({ text, input: this.values });
      const found = db.scripts.find(([part]) => text.includes(part))?.[1];
      const sets = (found ?? [[]]) as unknown[][];
      return { recordset: sets[0], recordsets: sets, rowsAffected: [db.affected(text)] };
    }
  }
  class Transaction { async begin() {} async commit() { db.commits += 1; } async rollback() { db.rollbacks += 1; } }
  const type = () => 'type';
  return {
    sql: { Request, Transaction, Int: 1, BigInt: 1, Bit: 1, MAX: 1, NVarChar: type, VarChar: type, Char: type },
    withMssqlPool: (work: (pool: unknown) => unknown) => work({ request: () => new Request() }),
  };
});


import { cardHash, questionHash } from '../rules';
import { createReport, markReportsTold, readReportExcerpts, readReports, readReportText, untold } from '../report-store';
import { reportHash } from '../reports';
import { acknowledgeQuestion, agentsFor, cardsOf, claimQuestion, createQuestion, decideCard, EXCERPT_LENGTH, excerptOf, finishQuestion, lateResults, maintainTalks, MAX_REFUSED_PER_DAY, MAX_REFUSED_PER_MESSAGE, listPermissions, listQuestions, permissionsFrom, readResult, withDefaults, recordPresence, readExcerpts, readTexts, savePermission } from '../store';

const SETTINGS = { protectedAgents: ['boss'], openByDefault: false, people: [], readers: [], editors: [], textDays: 90, timeoutSeconds: 180, generalPerMessage: 10, reports: { boss: ['u1'] }, reportReaders: {}, reportsPerDay: 2, reportLength: 2000, reportHour: 17, pushEveryReport: false, tellAnswers: false };
const ask = { to: 'other', topic: 'sales', company: 'RYAN', question: 'Open orders?', idConversation: 3, idMessage: 4, key: 'abcdefgh' };
const input = { ask, from: 1, to: 2, person: { id: 'u1', name: 'P', email: 'p@example.com' }, refusal: null as string | null };
const NOW = '2030-01-10T12:00:00.000Z';
const row = (extra: object = {}) => ({ now: NOW, from_code: 'asker', id_to: 2, is_blocked: false, all_topics: false, topics_json: '[]', max_per_day: 5, ends_at: null, ...extra });
const script = (part: string, ...sets: unknown[][]) => db.scripts.unshift([part, sets]);
const inserted = () => db.log.find((q) => q.text.includes('INSERT INTO dbo.agent_talk_request'))?.input;
const cardMade = () => db.log.some((q) => q.text.includes('dbo.agent_talk_card ('));

beforeEach(() => {
  db.scripts = []; db.log = []; db.commits = 0; db.rollbacks = 0; db.affected = () => 1;
  script('OBJECT_ID', [{ id: 1 }]);
  script('sp_getapplock', [{ held: 0 }]);
  // A live pair with no topic: every topic is missing.
  script('LEFT JOIN dbo.agent_talk_permission', [row()]);
  script('AS agent, COALESCE', [{ agent: 0, pair: 0, message: 0 }]);
  script('AS refused_tries', [{ day: 0, message: 0 }]);
  script('AS working', [{ working: 0 }]);
  script('AS connected', [{ connected: 1 }]);
  script('INSERT INTO dbo.agent_talk_request', [{ id: '7', status: 'pending', result: null, answer: null }]);
});

describe('createQuestion', () => {
  it.each([
    ['the topic', '[]', 'topic-missing'],
    ['the company', '[{"topic":"sales","companies":["GSS"]}]', 'company-missing'],
  ])('refuses at once, without a card, and says that %s is missing', async (_name, topics, result) => {
    script('LEFT JOIN dbo.agent_talk_permission', [row({ topics_json: topics })]);
    // Also when the other agent is away: the permission is the first reason.
    script('AS connected', [{ connected: 0 }]);
    await createQuestion(input, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'refused', route: 'none', result });
    expect(cardMade()).toBe(false);
    expect(db.commits).toBe(1);
  });
  it('goes directly with a line for every topic, without a card', async () => {
    script('LEFT JOIN dbo.agent_talk_permission', [row({ all_topics: true })]);
    await createQuestion(input, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'pending', route: 'direct' });
    expect(cardMade()).toBe(false);
  });
  it.each([
    ['a blocked pair', [row({ is_blocked: true })], null, 'blocked'],
    ['a pair without permission', [row({ topics_json: null, id_to: null })], null, 'blocked'],
    ['an ended permission', [row({ topics_json: '[{"topic":"sales","companies":null}]', ends_at: '2030-01-09T00:00:00.000Z' })], null, 'blocked'],
    ['personal data with every permission', [row({ all_topics: true })], 'personal-data', 'personal-data'],
  ])('refuses %s without a card', async (_name, rows, refusal, result) => {
    script('LEFT JOIN dbo.agent_talk_permission', rows);
    await createQuestion({ ...input, refusal }, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'refused', result, question: result === 'personal-data' ? null : ask.question });
    expect(cardMade()).toBe(false);
  });
  it('says at once that an agent is not connected', async () => {
    script('AS connected', [{ connected: 0 }]);
    script('LEFT JOIN dbo.agent_talk_permission', [row({ all_topics: true })]);
    await createQuestion(input, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'refused', result: 'not-connected', route: 'none' });
  });
  it('lets a line for every topic consult several agents for one message', async () => {
    script('LEFT JOIN dbo.agent_talk_permission', [row({ all_topics: true, max_per_day: 200 })]);
    script('AS agent, COALESCE', [{ agent: 9, pair: 1, message: 9 }]);
    await createQuestion(input, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'pending' });
    script('AS agent, COALESCE', [{ agent: 10, pair: 1, message: 10 }]);
    await expect(createQuestion(input, SETTINGS)).rejects.toMatchObject({ status: 429 });
    script('AS agent, COALESCE', [{ agent: 200, pair: 200, message: 0 }]);
    await expect(createQuestion(input, SETTINGS)).rejects.toMatchObject({ status: 429 });
  });
  it('gives the same row for the same key, and refuses the key with another question', async () => {
    script('r.request_key = @key', [{ id: '7', status: 'answered', result: null, answer: 'Three.', hash: questionHash(ask) }]);
    expect(await createQuestion(input, SETTINGS)).toEqual({ id: 7, status: 'answered', result: null, answer: 'Three.' });
    await expect(createQuestion({ ...input, ask: { ...ask, question: 'Another?' } }, SETTINGS)).rejects.toMatchObject({ status: 409 });
    expect(inserted()).toBeUndefined();
  });
  it.each([['day', { agent: 90, pair: 20, message: 0 }], ['message', { agent: 0, pair: 0, message: 3 }]])('stops at the limit of the %s', async (_name, used) => {
    script('AS agent, COALESCE', [used]);
    await expect(createQuestion(input, SETTINGS)).rejects.toMatchObject({ status: 429 });
  });
});

describe('refused tries', () => {
  const used = (day: number, message: number) => script('AS refused_tries', [{ day, message }]);
  const permitted = () => script('LEFT JOIN dbo.agent_talk_permission', [row({ topics_json: '[{"topic":"sales","companies":null}]' })]);
  it('do not count for the limits of the permitted questions', async () => {
    await createQuestion(input, SETTINGS);
    const count = db.log.find((q) => q.text.includes('AS agent, COALESCE'))?.text ?? '';
    // Both counts leave them out: the one of the day and the one of the message.
    expect(count.split("NOT (route = 'none' AND COALESCE(result, '') <> 'not-connected')")).toHaveLength(3);
  });
  it.each([['day', MAX_REFUSED_PER_DAY, 0], ['message', 0, MAX_REFUSED_PER_MESSAGE]])('stop at their own limit of the %s, for every kind of refusal, without a reason', async (_name, day, message) => {
    used(day, message);
    const texts: string[] = [];
    for (const [rows, refusal] of [[[row()], null], [[row({ is_blocked: true })], null], [[row()], 'person'], [[row()], 'personal-data']] as const) {
      script('LEFT JOIN dbo.agent_talk_permission', [...rows]);
      await createQuestion({ ...input, refusal }, SETTINGS).catch((e) => { expect(e).toMatchObject({ status: 429 }); texts.push(e.message); });
    }
    expect(texts).toHaveLength(4);
    expect(new Set(texts)).toEqual(new Set(['Se alcanzó el límite de preguntas. Intente después.']));
    expect(inserted()).toBeUndefined();
  });
  it('are recorded until that limit', async () => {
    used(MAX_REFUSED_PER_DAY - 1, MAX_REFUSED_PER_MESSAGE - 1);
    await createQuestion(input, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'refused', result: 'topic-missing' });
  });
  it('count over every agent that is asked, so another agent does not start a new count', async () => {
    await createQuestion(input, SETTINGS);
    const count = db.log.find((q) => q.text.includes('AS refused_tries'));
    expect(count?.input).toEqual({ from: 1, message: 4 });
    expect(count?.text).not.toContain('id_to');
  });
  it('do not stop a permitted question', async () => {
    used(MAX_REFUSED_PER_DAY, MAX_REFUSED_PER_MESSAGE);
    permitted();
    await createQuestion(input, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'pending', route: 'direct' });
    // Also when the other agent is away: it had the permission.
    script('AS connected', [{ connected: 0 }]);
    db.log = [];
    await createQuestion(input, SETTINGS);
    expect(inserted()).toMatchObject({ result: 'not-connected' });
  });
});

describe('the fences of createQuestion', () => {
  it('a row for every agent opens nothing, and its block closes the lines', async () => {
    script('LEFT JOIN dbo.agent_talk_permission', [row({ id_to: null, all_topics: true, from_code: 'nobody' })]);
    await createQuestion(input, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'refused', result: 'blocked' });
    script('LEFT JOIN dbo.agent_talk_permission', [row({ id_to: null, is_blocked: true }), row({ all_topics: true })]);
    db.log = [];
    await createQuestion(input, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'refused', result: 'blocked' });
  });
  it('keeps the limit of the pair', async () => {
    script('LEFT JOIN dbo.agent_talk_permission', [row({ id_to: null, all_topics: true, max_per_day: 200 }), row({ max_per_day: 2 })]);
    script('AS agent, COALESCE', [{ agent: 2, pair: 2, message: 0 }]);
    await expect(createQuestion(input, SETTINGS)).rejects.toMatchObject({ status: 429 });
  });
  it('refuses a second level: an agent that answers does not ask for the same person', async () => {
    script('AS working', [{ working: 1 }]);
    await expect(createQuestion(input, SETTINGS)).rejects.toMatchObject({ status: 403 });
    expect(db.log.find((q) => q.text.includes('AS working'))?.input).toMatchObject({ from: 1, person: 'u1' });
    expect(inserted()).toBeUndefined();
  });
});

it('says what an agent may ask: its lines, and nothing while its block is on', async () => {
  const line = row({ all_topics: true, to: 'other' });
  script('SELECT p.id_to, t.code AS [to]', [row({ id_to: null, all_topics: true, to: null }), line]);
  expect((await permissionsFrom(1)).map((p) => p.to)).toEqual(['other']);
});

describe('the end of the texts', () => {
  const purges = () => db.log.filter((q) => q.text.includes('SET question = NULL'));
  it('deletes in batches until nothing is left, with the feature on or off', async () => {
    let left = 1200;
    db.affected = (text) => {
      if (!text.includes('SET question = NULL')) return 1;
      const n = Math.min(left, 500);
      left -= n;
      return n;
    };
    expect(await maintainTalks()).toBe(1201);
    expect(db.log.some((q) => q.text.includes('SET body = NULL WHERE body IS NOT NULL AND text_until <= SYSUTCDATETIME()'))).toBe(true);
    expect(purges()).toHaveLength(3);
    expect(purges().every((q) => q.text.includes('question IS NOT NULL AND text_until <= SYSUTCDATETIME()'))).toBe(true);
  });
  it('does nothing without the tables', async () => {
    script('OBJECT_ID', [{ id: null }]);
    expect(await maintainTalks()).toBe(0);
    expect(purges()).toHaveLength(0);
  });
  it('stays out of the polls', async () => {
    await claimQuestion(2, SETTINGS);
    await lateResults(1);
    expect(db.log.filter((q) => /TOP \((?:200|500)\)/.test(q.text))).toHaveLength(0);
  });
  it('deletes the question at once when the answer has personal data', async () => {
    script('AS found FROM', [{ found: 1 }]);
    await finishQuestion(2, 7, 't', { refused: 'personal-data' }, SETTINGS);
    expect(db.log.at(-1)?.text).toContain("question = CASE WHEN @result = 'personal-data' THEN NULL");
  });
});

it('gives a question after its time as expired, although nobody closed it yet', async () => {
  await lateResults(1);
  expect(db.log.at(-1)?.text).toContain("THEN 'expired'");
  expect(db.log.at(-1)?.text).toMatch(/\(r\.status IN \('waiting'/);
  expect(db.log.at(-1)?.text).toContain("OR (r.status = 'claimed' AND r.attempts >= 3 AND r.lease_until <= SYSUTCDATETIME())");
});

describe('decideCard', () => {
  const questions = [{ id: '7', text: 'q', hash: 'h1', person: 'P', at: NOW }];
  const hash = cardHash(30, [{ id: 7, hash: 'h1' }]);
  const card = { id_from: 1, id_to: 2, to_code: 'other', topic: 'sales', company: 'RYAN', is_open: 1, owner: 'op@example.com' };
  const written = () => db.log.find((q) => q.text.includes('INSERT INTO dbo.agent_talk_permission'))?.input;
  const decided = () => db.log.find((q) => q.text.includes('SET status = @choice'))?.input;
  beforeEach(() => {
    script('SELECT id_from FROM dbo.agent_talk_card', [{ id_from: 1 }]);
    script('AS to_code', [card]);
    script("r.status = 'waiting' AND r.expires_at", questions);
  });
  it('once opens only these questions', async () => {
    await decideCard('OP@example.com', 30, hash, 'once', SETTINGS);
    expect(decided()).toMatchObject({ choice: 'once', actor: 'op@example.com' });
    expect(written()).toBeUndefined();
  });
  it('always adds only the topic and the company of the card', async () => {
    await decideCard('op@example.com', 30, hash, 'always', SETTINGS);
    expect(JSON.parse(String(written()?.topics))).toEqual([{ topic: 'sales', companies: ['RYAN'] }]);
    expect(written()).toMatchObject({ all: false, card: 30 });
  });
  it.each([
    ['no permission of the pair', []],
    ['an ended permission of the pair', [row({ ends_at: '2030-01-09T00:00:00.000Z' })]],
  ])('always does not open or renew a pair: a row for every agent and %s', async (_name, pair) => {
    script('LEFT JOIN dbo.agent_talk_permission', [row({ id_to: null, topics_json: '[{"topic":"inventory","companies":null}]', ends_at: '2030-01-11T00:00:00.000Z' }), ...pair]);
    await expect(decideCard('op@example.com', 30, hash, 'always', SETTINGS)).rejects.toMatchObject({ status: 409 });
    expect(written()).toBeUndefined();
    expect(decided()).toBeUndefined();
    // The line is gone: the operator cannot answer the waiting question either.
    await expect(decideCard('op@example.com', 30, hash, 'once', SETTINGS)).rejects.toMatchObject({ status: 409 });
    expect(decided()).toBeUndefined();
  });
  it.each([[1, true], [0, false]])('the card says if the pair is open: %s', async (open, canAlways) => {
    script('AS canAlways', [{ id: '30', from: 'asker', fromName: 'A', to: 'other', toName: 'O', topic: 'sales', company: null, expiresAt: NOW, canAlways: open }]);
    expect(await cardsOf('op@example.com')).toMatchObject([{ id: 30, canAlways }]);
    expect(db.log.find((q) => q.text.includes('AS canAlways'))?.text).toMatch(/a\.id_from = c\.id_from AND a\.id_to = c\.id_to AND a\.is_blocked = 0/);
  });
  it('keeps an authorized question until the end of its card', async () => {
    await decideCard('op@example.com', 30, hash, 'once', SETTINGS);
    expect(db.log.at(-1)?.text).toContain('IIF(expires_at > DATEADD(SECOND, @timeout, SYSUTCDATETIME()), expires_at,');
  });
  it('is only for the person that answers for that agent', async () => {
    await expect(decideCard('admin@example.com', 30, hash, 'once', SETTINGS)).rejects.toMatchObject({ status: 404 });
    expect(decided()).toBeUndefined();
  });
  it('works once, and only over the questions that the person saw', async () => {
    await expect(decideCard('op@example.com', 30, 'old', 'once', SETTINGS)).rejects.toMatchObject({ status: 409 });
    script('AS to_code', [{ ...card, is_open: 0 }]);
    await expect(decideCard('op@example.com', 30, hash, 'once', SETTINGS)).rejects.toMatchObject({ status: 409 });
    expect(decided()).toBeUndefined();
  });
  it('does not win over a block or over a protected agent, but "no" always works', async () => {
    for (const rows of [[row({ ends_at: '2030-01-09T00:00:00.000Z' })], [row({ topics_json: null, id_to: null })]]) {
      script('LEFT JOIN dbo.agent_talk_permission', rows);
      await expect(decideCard('op@example.com', 30, hash, 'always', SETTINGS)).rejects.toMatchObject({ status: 409 });
    }
    script('LEFT JOIN dbo.agent_talk_permission', [row()]);
    script('AS to_code', [{ ...card, to_code: 'Boss' }]);
    await expect(decideCard('op@example.com', 30, hash, 'always', SETTINGS)).rejects.toMatchObject({ status: 409 });
    // A card never opens a topic that only the permission of the pair opens.
    script('AS to_code', [{ ...card, topic: 'work_notes', company: null }]);
    await expect(decideCard('op@example.com', 30, hash, 'once', SETTINGS)).rejects.toMatchObject({ status: 409 });
    script('AS to_code', [card]);
    script('LEFT JOIN dbo.agent_talk_permission', [row({ is_blocked: true })]);
    await expect(decideCard('op@example.com', 30, hash, 'once', SETTINGS)).rejects.toMatchObject({ status: 409 });
    await decideCard('op@example.com', 30, hash, 'no', SETTINGS);
    expect(decided()).toMatchObject({ choice: 'no' });
  });
});

describe('savePermission', () => {
  const next = { from: 'asker', to: 'other', blocked: false, allTopics: true, topics: [], maxPerDay: 5, endsAt: null };
  const seen = { from: 'asker', to: 'other', blocked: false, allTopics: false, topics: [], maxPerDay: 5, endsAt: null };
  const written = () => db.log.filter((q) => q.text.includes('UPDATE dbo.agent_talk_permission'));
  const stored = (...rows: object[]) => script('ends_at FROM dbo.agent_talk_permission WHERE id_from', rows);
  beforeEach(() => script('WHERE is_active = 1', [{ id: 1, code: 'asker' }, { id: 2, code: 'other' }]));
  it('saves over the permission that the person saw', async () => {
    stored(row());
    await savePermission(next, seen, 'admin@example.com');
    expect([written().length, db.commits]).toEqual([1, 1]);
  });
  it.each([
    ['another editor closed the line', row({ is_blocked: true }), seen],
    ['the request does not say what the person saw', row(), undefined],
    ['the line is new for this person, but it exists', row({ is_blocked: true }), null],
    ['the line is not there now', null, seen],
  ])('writes nothing when %s', async (_name, now, before) => {
    stored(...(now ? [now] : []));
    await expect(savePermission(next, before, 'admin@example.com')).rejects.toMatchObject({ status: 409 });
    expect([written(), db.commits, db.rollbacks]).toEqual([[], 0, 1]);
  });
});

describe('claimQuestion', () => {
  const taken = { id: '7', token: 't', id_from: 1, id_person: 'u1', person_name: 'P', person_email: 'p@example.com', topic: 'sales', company: 'RYAN', question: 'q', route: 'direct', at: NOW, expires_at: NOW };
  const refused = () => db.log.find((q) => q.text.includes('SET status = @status, result = @result'))?.input;
  beforeEach(() => {
    script('WITH next AS', [taken]);
    script('CROSS JOIN dbo.agent t', [{ from: 'asker', name: 'Asker', to: 'other', active: 1 }]);
    script('SELECT COUNT(*) AS found', [{ found: 1 }]);
    script('LEFT JOIN dbo.agent_talk_permission', [row({ topics_json: '[{"topic":"sales","companies":["RYAN"]}]' })]);
  });
  it('delivers a question that is still allowed', async () => {
    expect(await claimQuestion(2, SETTINGS)).toMatchObject({ id: 7, token: 't', from: 'asker' });
    expect(refused()).toBeUndefined();
  });
  it('refuses it when the permission ended or the person is not active', async () => {
    script('LEFT JOIN dbo.agent_talk_permission', [row()]);
    expect(await claimQuestion(2, SETTINGS)).toBeNull();
    expect(refused()).toMatchObject({ result: 'topic-missing' });
    for (const [change, result] of [[{ topics_json: '[{"topic":"sales","companies":["GSS"]}]' }, 'company-missing'], [{ ends_at: '2030-01-09T00:00:00.000Z' }, 'blocked']] as const) {
      script('LEFT JOIN dbo.agent_talk_permission', [row(change)]);
      db.log = [];
      expect(await claimQuestion(2, SETTINGS)).toBeNull();
      expect(refused()).toMatchObject({ result });
    }
  });
  it('delivers a question that the operator authorized once, except after a block', async () => {
    script('WITH next AS', [{ ...taken, route: 'card' }]);
    script('LEFT JOIN dbo.agent_talk_permission', [row()]);
    expect(await claimQuestion(2, SETTINGS)).not.toBeNull();
    for (const end of [{ is_blocked: true }, { ends_at: '2030-01-09T00:00:00.000Z' }, { topics_json: null, id_to: null }]) {
      script('LEFT JOIN dbo.agent_talk_permission', [row(end)]);
      expect(await claimQuestion(2, SETTINGS)).toBeNull();
    }
  });
  it('gives the time to answer from the delivery, and again from the acknowledgement of an authorized question', async () => {
    await claimQuestion(2, SETTINGS);
    const claim = db.log.find((q) => q.text.includes('WITH next AS'));
    expect(claim?.text).toContain('IIF(inserted.expires_at < DATEADD(SECOND, @timeout, SYSUTCDATETIME()), inserted.expires_at,');
    expect(claim?.input.timeout).toBe(180);
    await acknowledgeQuestion(2, 7, 't', SETTINGS);
    expect(db.log.at(-1)?.text).toContain("WHEN route = 'card' AND status = 'claimed' THEN DATEADD(SECOND, @timeout");
  });
  it('records that the agent asked for its questions, not at every call', async () => {
    await recordPresence(2);
    expect(db.log.at(-1)?.input).toEqual({ agent: 2 });
    expect(db.log.at(-1)?.text).toContain('last_poll_at > DATEADD(SECOND, -30,');
  });
  it('never delivers after the time', async () => {
    await claimQuestion(2, SETTINGS);
    expect(db.log.find((q) => q.text.includes('WITH next AS'))?.text).toContain('expires_at > SYSUTCDATETIME()');
  });
});

it('records the reader before it returns the texts, in one transaction', async () => {
  script('INSERT INTO dbo.agent_talk_text_access', [{ question: 'q', answer: 'a', textUntil: NOW }]);
  expect(await readTexts(7, 'reader@example.com')).toMatchObject({ question: 'q' });
  expect(db.log.at(-1)?.input).toMatchObject({ id: 7, reader: 'reader@example.com' });
  expect(db.commits).toBe(1);
});

describe('the start of the texts in a list', () => {
  const LONG = 'x'.repeat(EXCERPT_LENGTH + 1);
  it('records the reader and gives the texts in one transaction, each question once', async () => {
    script('INSERT INTO dbo.agent_talk_text_access', [{ id: '7', question: LONG, answer: 'a\n\nb' }, { id: '8', question: 'q', answer: null }]);
    const found = await readExcerpts([7, 8, 9], 'reader@example.com');
    expect([...found]).toEqual([[7, { text: `${'x'.repeat(EXCERPT_LENGTH - 1)}…`, answer: 'a b' }], [8, { text: 'q', answer: null }]]);
    const { text, input } = db.log.at(-1)!;
    expect(input).toEqual({ ids: '[7,8,9]', reader: 'reader@example.com', length: EXCERPT_LENGTH + 1 });
    expect(text).toContain('r.text_until > SYSUTCDATETIME()');
    expect(text).toMatch(/NOT EXISTS \(SELECT 1 FROM dbo\.agent_talk_text_access x WITH \(UPDLOCK, HOLDLOCK\)/);
    expect(db.commits).toBe(1);
  });
  it('records a report once for the list, and only the reports that still have a text', async () => {
    script('LEFT(r.body', [{ id: '9', text: 'Three lots came.' }]);
    expect([...(await readReportExcerpts([9, 10], 'admin1'))]).toEqual([[9, { text: 'Three lots came.', answer: null }]]);
    const record = db.log.find((q) => q.text.includes('INSERT INTO dbo.agent_talk_report_reading'))!;
    expect(record.input).toMatchObject({ ids: '[9]', reader: 'admin1', kind: 'audit', once: true });
    expect(db.log.some((q) => q.text.includes('agent_talk_report_notice'))).toBe(false);
    expect(db.commits).toBe(1);
  });
  it.each([
    ['questions', () => readExcerpts([9], 'reader@example.com')],
    ['reports', () => readReportExcerpts([9], 'admin1')],
  ])('gives no text when the record fails: %s', async (_name, read) => {
    script('LEFT(r.body', [{ id: '9', text: 'secret' }]);
    db.affected = (text) => { if (/INSERT INTO dbo\.agent_talk_(text_access|report_reading)/.test(text)) throw new Error('no record'); return 1; };
    await expect(read()).rejects.toThrow('no record');
    expect(db.commits).toBe(0);
    expect(db.rollbacks).toBe(1);
  });
  it('asks nothing for an empty page', async () => {
    expect((await readExcerpts([], 'r')).size + (await readReportExcerpts([], 'r')).size).toBe(0);
    expect(db.log).toHaveLength(0);
  });
  it('never leaves half of a character', () => {
    expect(excerptOf(`${'x'.repeat(EXCERPT_LENGTH - 2)}\u{1F600}yy`)).toBe(`${'x'.repeat(EXCERPT_LENGTH - 2)}…`);
    expect(excerptOf('x'.repeat(EXCERPT_LENGTH))).toHaveLength(EXCERPT_LENGTH);
  });
});

it('shows today only the questions that use the daily limit', async () => {
  await listPermissions();
  expect(db.log.at(-1)?.text).toMatch(/r\.created_at >= .+ AND NOT \(route = 'none' AND COALESCE\(result, ''\) <> 'not-connected'\)\) AS today/);
});

describe('a topic that only the permission of the pair opens', () => {
  const END = '2030-02-01T00:00:00.000Z';
  const notes = { ...ask, topic: 'work_notes', company: null };
  const granted = (extra: object = {}) => row({ topics_json: '[{"topic":"work_notes","companies":null}]', ends_at: END, ...extra });
  const everyone = row({ id_to: null, all_topics: true });
  const CLOSED: Array<[string, unknown[], string?]> = [
    ['no permission', [row({ topics_json: null, id_to: null })], 'blocked'],
    ['only the general permission', [everyone], 'blocked'],
    ['a permission for another topic', [everyone, row({ topics_json: '[{"topic":"sales","companies":null}]', ends_at: END })]],
    ['an ended permission', [everyone, granted({ ends_at: '2030-01-09T00:00:00.000Z' })], 'blocked'],
    ['a withdrawn permission', [everyone, row({ ends_at: END })]],
    ['a blocked pair', [everyone, granted({ is_blocked: true })], 'blocked'],
  ];
  const finished = () => db.log.find((q) => q.text.includes('SET status = @status'))?.input;
  const taken = { id: '7', token: 't', id_from: 1, id_person: 'u1', person_name: 'P', person_email: 'p@example.com', topic: 'work_notes', company: null, question: 'q', route: 'direct', at: NOW, expires_at: '2030-01-10T12:03:00.000Z' };
  beforeEach(() => {
    script('WITH next AS', [taken]);
    script('SELECT f.code AS [from]', [{ from: 'asker', name: 'Asker', to: 'other', active: 1 }]);
    script('AS found', [{ found: 1 }]);
    script('id_from AS asker', [{ asker: 1, topic: 'work_notes', company: null, route: 'direct' }]);
  });

  it('goes directly, and the delivery says that the pair opened it', async () => {
    script('LEFT JOIN dbo.agent_talk_permission', [everyone, granted()]);
    await createQuestion({ ...input, ask: notes }, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'pending', route: 'direct' });
    expect(await claimQuestion(2, SETTINGS)).toMatchObject({ route: 'pair', topic: 'work_notes', expiresAt: taken.expires_at });
    await finishQuestion(2, 7, 't', { answer: 'A' }, SETTINGS);
    expect(finished()).toMatchObject({ status: 'answered', answer: 'A' });
  });
  it('gives no more time than the permission', async () => {
    script('LEFT JOIN dbo.agent_talk_permission', [granted({ ends_at: '2030-01-10T12:01:00.000Z' })]);
    expect(await claimQuestion(2, SETTINGS)).toMatchObject({ expiresAt: '2030-01-10T12:01:00.000Z' });
  });
  it.each(CLOSED)('refuses the question, the delivery and the answer with %s', async (_name, rows, result = 'topic-missing') => {
    script('LEFT JOIN dbo.agent_talk_permission', rows);
    await createQuestion({ ...input, ask: notes }, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'refused', result, route: 'none' });
    expect(cardMade()).toBe(false);
    expect(await claimQuestion(2, SETTINGS)).toBeNull();
    // An older card does not open it either.
    for (const route of ['direct', 'card']) {
      script('WITH next AS', [{ ...taken, route }]);
      script('id_from AS asker', [{ asker: 1, topic: 'work_notes', company: null, route }]);
      db.log = [];
      expect(await claimQuestion(2, SETTINGS)).toBeNull();
      expect(finished()).toMatchObject({ status: 'refused', result });
      db.log = [];
      await finishQuestion(2, 7, 't', { answer: 'A' }, SETTINGS);
      expect(finished()).toMatchObject({ status: 'refused', result, answer: null });
    }
  });
  it('looks for the permission in the direction of the question', async () => {
    await createQuestion({ ...input, ask: notes, from: 2, to: 1 }, SETTINGS);
    const looked = db.log.find((q) => q.text.includes('LEFT JOIN dbo.agent_talk_permission'));
    expect(looked?.input).toMatchObject({ from: 2, to: 1 });
    expect(looked?.text).toContain('p.id_from = @from AND (p.id_to = @to OR p.id_to IS NULL)');
    // The same row of the other direction is not the pair of this one.
    script('LEFT JOIN dbo.agent_talk_permission', [granted()]);
    db.log = [];
    await createQuestion({ ...input, ask: { ...notes, key: 'ijklmnop' }, from: 2, to: 1 }, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'refused', result: 'blocked' });
  });
  it.each([
    ['direct', '[{"topic":"sales","companies":null}]', 'answered'],
    ['direct', '[]', 'refused'],
    ['card', '[]', 'answered'],
  ])('checks another topic with the rule of the delivery: %s with %s', async (route, topics, status) => {
    script('id_from AS asker', [{ asker: 1, topic: 'sales', company: 'RYAN', route }]);
    script('LEFT JOIN dbo.agent_talk_permission', [row({ topics_json: topics })]);
    await finishQuestion(2, 7, 't', { answer: 'A' }, SETTINGS);
    expect(finished()).toMatchObject({ status });
  });
  it.each(['direct', 'card'])('gives no answer after the permission ended: %s', async (route) => {
    script('id_from AS asker', [{ asker: 1, topic: 'sales', company: 'RYAN', route }]);
    script('LEFT JOIN dbo.agent_talk_permission', [row({ ends_at: '2030-01-09T00:00:00.000Z' })]);
    await finishQuestion(2, 7, 't', { answer: 'A' }, SETTINGS);
    expect(finished()).toMatchObject({ status: 'refused', result: 'blocked', answer: null });
  });
});

describe('reports', () => {
  const content = { to: 'boss', topic: 'other', company: null, urgent: true, text: 'Three lots came.', idConversation: 3, idMessage: 4, key: 'abcdefgh' };
  const sent = { report: content, from: 1, to: 3, person: input.person, refusal: null as string | null };
  const saved = () => db.log.find((q) => q.text.includes('INSERT INTO dbo.agent_talk_report ('))?.input;
  const readings = () => db.log.filter((q) => q.text.includes('INSERT INTO dbo.agent_talk_report_reading'));
  beforeEach(() => {
    script('AS reports', [{ reports: 1 }]);
    script('INSERT INTO dbo.agent_talk_report (', [{ id: '9' }]);
  });
  it('stores the text and gives it back exactly', async () => {
    expect(await createReport(sent, SETTINGS)).toEqual({ id: 9, status: 'received', result: null, text: content.text });
    expect(saved()).toMatchObject({ from: 1, to: 3, person: 'u1', urgent: true, body: content.text, days: 90 });
    expect(db.log.find((q) => q.text.includes('sp_getapplock'))?.input.name).toBe('agent-talks:report:u1');
  });
  it('stores a refused report without its text', async () => {
    expect(await createReport({ ...sent, refusal: 'personal-data' }, SETTINGS)).toMatchObject({ status: 'refused', text: null });
    expect(saved()).toMatchObject({ status: 'refused', result: 'personal-data', body: null });
  });
  it('stops at the daily limit of the person, and while the agent serves another agent', async () => {
    script('AS reports', [{ reports: 2 }]);
    await expect(createReport(sent, SETTINGS)).rejects.toMatchObject({ status: 429 });
    script('AS working', [{ working: 1 }]);
    await expect(createReport(sent, SETTINGS)).rejects.toMatchObject({ status: 403 });
    expect(saved()).toBeUndefined();
  });
  it('gives the same report for the same key, and refuses other content', async () => {
    script('r.body_hash AS hash', [{ id: '9', status: 'received', result: null, hash: reportHash(content), text: 'Three lots came.' }]);
    expect(await createReport(sent, SETTINGS)).toMatchObject({ id: 9, status: 'received' });
    await expect(createReport({ ...sent, report: { ...content, text: 'x' } }, SETTINGS)).rejects.toMatchObject({ status: 409 });
    expect(saved()).toBeUndefined();
  });
  it('records each reading, and gives only the companies of the person', async () => {
    script('SELECT TOP (20)', [{ id: '9', from: 'asker', urgent: 1, text: 't' }]);
    expect(await readReports(3, 'u1', ['RYAN'], null)).toHaveLength(1);
    expect(readings()[0].input).toMatchObject({ ids: '[9]', reader: 'u1', kind: 'chat' });
    expect(db.log.find((q) => q.text.includes('SELECT TOP (20)'))?.input.companies).toBe('["RYAN"]');
  });
  it('does not give a text to the audit when the reading cannot be recorded', async () => {
    db.affected = (text) => { if (text.includes('report_reading')) throw new Error('down'); return 1; };
    await expect(readReportText(9, 'reader', true)).rejects.toThrow('down');
    expect(db.commits).toBe(0);
  });
  it('marks as seen only the own notice of the reader, and not without the table', async () => {
    const seen = () => db.log.filter((q) => q.text.includes('SET seen_at'));
    await readReportText(9, 'reader', false);
    expect(seen()).toHaveLength(0);
    await readReportText(9, 'reader', true);
    expect(seen()[0].input).toEqual({ id: 9, reader: 'reader' });
    expect(seen()[0].text).toContain('id_reader = @reader AND seen_at IS NULL');
  });
  it('tells the urgent ones at once and the other ones after the summary, once for each person', async () => {
    await untold(3, 'u1', [], new Date('2030-01-10T22:00:00Z'));
    const { text, input: values } = db.log.at(-1)!;
    expect(text).toContain('(r.is_urgent = 1 OR r.created_at <= CONVERT(datetime2(3), @summary, 126))');
    expect(text).toMatch(/NOT EXISTS .*x\.kind = 'told'/);
    expect(values.summary).toBe('2030-01-10T22:00:00.000');
  });
  it('marks as told only its own reports, in its own direct conversation', async () => {
    script('id_user AS person', []);
    expect(await markReportsTold(3, 5, [9])).toBe(false);
    script('id_user AS person', [{ person: 'u1' }]);
    script('SELECT id_report AS id FROM', [{ id: '9' }]);
    expect(await markReportsTold(3, 5, [9, 10])).toBe(true);
    expect(readings().at(-1)?.input).toMatchObject({ ids: '[9]', reader: 'u1', kind: 'told' });
  });
});

describe('agentsFor', () => {
  const agent = (id: number, code: string, connected = 1, known = 1) => ({ id, code, name: code.toUpperCase(), sender: 'Asker', known, connected, now: NOW });
  const allowed = (extra: object = {}) => ({ idTo: null, blocked: false, allTopics: true, topics: [], maxPerDay: 5, endsAt: null, ...extra });
  const codes = async (permissions: ReturnType<typeof allowed>[]) => (await agentsFor(1, permissions, SETTINGS)).agents.map((a) => a.code);
  beforeEach(() => script('LEFT JOIN dbo.agent_talk_presence p', [agent(2, 'other'), agent(3, 'Boss'), agent(4, 'quiet', 0)]));

  it('gives the codes of a general permission, without a protected agent', async () => {
    expect(await agentsFor(1, [allowed()], SETTINGS)).toEqual({
      agents: [{ id: 2, code: 'other', name: 'OTHER', connected: true }, { id: 4, code: 'quiet', name: 'QUIET', connected: false }], reportTo: [{ code: 'Boss', name: 'BOSS' }],
    });
    expect(db.log.at(-1)?.input).toEqual({ from: 1 });
  });
  it('lists the destination of a report before its first connection, and never as an agent to ask', async () => {
    script('LEFT JOIN dbo.agent_talk_presence p', [agent(2, 'other', 0, 0), agent(3, 'boss', 0, 0)]);
    expect(await agentsFor(1, [allowed()], SETTINGS)).toEqual({ agents: [], reportTo: [{ code: 'boss', name: 'BOSS' }] });
  });
  it('leaves out the agent itself and an inactive one, and counts work as a connection', async () => {
    await agentsFor(1, [allowed()], SETTINGS);
    const text = db.log.at(-1)?.text ?? '';
    expect(text).toContain('t.is_active = 1 AND t.id_agent <> @from');
    expect(text).toMatch(/OR EXISTS \(SELECT 1 FROM dbo\.agent_talk_request WHERE id_to = t\.id_agent AND/);
  });
  it('gives nobody without a permission, and still says who receives reports', async () => {
    expect(await agentsFor(1, [], SETTINGS)).toEqual({ agents: [], reportTo: [{ code: 'Boss', name: 'BOSS' }] });
  });
  it('lists the destination of a directed pair only for its sender', async () => {
    const reportTo = async (pair: string) => (await agentsFor(1, [], { ...SETTINGS, reports: { [pair]: ['u1'] } })).reportTo.map((a) => a.code);
    expect([await reportTo('asker>other'), await reportTo('quiet>other')]).toEqual([['other'], []]);
  });
  it('respects a block, an end and a pair without topics', async () => {
    expect(await codes([allowed(), allowed({ idTo: 2, blocked: true })])).toEqual(['quiet']);
    expect(await codes([allowed({ blocked: true }), allowed({ idTo: 2 })])).toEqual([]);
    expect(await codes([allowed({ endsAt: '2030-01-01T00:00:00.000Z' })])).toEqual([]);
    expect(await codes([allowed({ idTo: 2, allTopics: false })])).toEqual([]);
    expect(await codes([allowed({ idTo: 2, allTopics: false, topics: [{ topic: 'sales', companies: null }] as never[] })])).toEqual(['other']);
  });
});

describe('the communication that is open by default', () => {
  const OPEN = { ...SETTINGS, openByDefault: true };
  const nothing = [row({ topics_json: null, id_to: null })];
  const taken = { id: '7', token: 't', id_from: 1, id_person: 'u1', person_name: 'P', person_email: 'p@example.com', topic: 'work_notes', company: null, question: 'q', route: 'direct', at: NOW, expires_at: '2030-01-10T12:03:00.000Z' };
  const finished = () => db.log.find((q) => q.text.includes('SET status = @status'))?.input;
  beforeEach(() => {
    script('WITH next AS', [taken]);
    script('SELECT f.code AS [from]', [{ from: 'asker', name: 'Asker', to: 'other', active: 1 }]);
    script('AS found', [{ found: 1 }]);
    script('id_from AS asker', [{ asker: 1, topic: 'work_notes', company: null, route: 'direct' }]);
  });
  it.each(['sales', 'work_notes'])('asks, delivers and answers without a stored permission: %s', async (topic) => {
    script('LEFT JOIN dbo.agent_talk_permission', nothing);
    await createQuestion({ ...input, ask: { ...ask, topic } }, OPEN);
    expect(inserted()).toMatchObject({ status: 'pending', route: 'direct' });
    expect(await claimQuestion(2, OPEN)).toMatchObject({ topic: 'work_notes', expiresAt: taken.expires_at });
    await finishQuestion(2, 7, 't', { answer: 'A' }, OPEN);
    expect(finished()).toMatchObject({ status: 'answered', answer: 'A' });
  });
  it.each([
    ['a block of the pair', [row({ is_blocked: true })], 'blocked'],
    ['a block of the agent', [row({ id_to: null, is_blocked: true })], 'blocked'],
    ['a permission that ended', [row({ all_topics: true, ends_at: '2030-01-09T00:00:00.000Z' })], 'blocked'],
    ['a permission for another topic', [row({ topics_json: '[{"topic":"stock","companies":null}]' })], 'topic-missing'],
  ])('%s still refuses the question and the answer', async (_name, rows, result) => {
    script('LEFT JOIN dbo.agent_talk_permission', rows);
    await createQuestion(input, OPEN);
    expect(inserted()).toMatchObject({ status: 'refused', result });
    db.log = [];
    await finishQuestion(2, 7, 't', { answer: 'A' }, OPEN);
    expect(finished()).toMatchObject({ status: 'refused', answer: null });
  });
  it('question 21 of the day passes without a stored permission, and a stored limit of 20 still stops it', async () => {
    script('AS agent, COALESCE', [{ agent: 20, pair: 20, message: 0 }]);
    script('LEFT JOIN dbo.agent_talk_permission', nothing);
    await createQuestion(input, OPEN);
    expect(inserted()).toMatchObject({ status: 'pending' });
    script('LEFT JOIN dbo.agent_talk_permission', [row({ all_topics: true, max_per_day: 20 })]);
    await expect(createQuestion(input, OPEN)).rejects.toThrow('límite diario');
  });
  it.each([['the day', { agent: 0, pair: 1000, message: 0 }], ['the message', { agent: 0, pair: 0, message: 10 }]])('keeps the usual limit of %s', async (_name, used) => {
    script('LEFT JOIN dbo.agent_talk_permission', nothing);
    script('AS agent, COALESCE', [used]);
    await expect(createQuestion(input, OPEN)).rejects.toThrow(/límite|permite 10/);
    expect(inserted()).toBeUndefined();
  });
  it('a pair without a row has the same questions per message as every topic', async () => {
    script('AS agent, COALESCE', [{ agent: 0, pair: 0, message: 9 }]);
    for (const rows of [nothing, [row({ all_topics: true, topics_json: '[]' })]]) {
      script('LEFT JOIN dbo.agent_talk_permission', rows);
      db.log = [];
      await createQuestion(input, OPEN);
      expect(inserted()).toMatchObject({ status: 'pending', route: 'direct' });
    }
  });
  it('delivers an explicit topic as granted by a person only with a stored permission that names it', async () => {
    for (const rows of [nothing, [row({ all_topics: true, topics_json: '[]' })]]) {
      script('LEFT JOIN dbo.agent_talk_permission', rows);
      expect(await claimQuestion(2, OPEN)).toMatchObject({ route: 'direct', topic: 'work_notes' });
    }
    script('LEFT JOIN dbo.agent_talk_permission', [row({ all_topics: true, topics_json: '[{"topic":"work_notes","companies":null}]', ends_at: '2030-01-11T00:00:00.000Z' })]);
    expect(await claimQuestion(2, OPEN)).toMatchObject({ route: 'pair', topic: 'work_notes' });
  });
  it('a stored permission for every topic gives the agent the same as the default, with its own limit', () => {
    const plain = { to: 'other', idTo: 2, blocked: false, allTopics: true, topics: [], maxPerDay: 50, endsAt: null };
    expect(withDefaults([plain], [])).toEqual([{ ...plain, byDefault: true, topics: [{ topic: 'work_notes', companies: null }] }]);
    expect(withDefaults([{ ...plain, endsAt: '2030-02-01T00:00:00.000Z' }], [])).toMatchObject([{ topics: [] }]);
  });
  it('lists every agent that can answer, and says what the default gives', async () => {
    const agent = (id: number, code: string) => ({ id, code, name: code.toUpperCase(), sender: 'Asker', known: 1, connected: 1, now: NOW });
    script('LEFT JOIN dbo.agent_talk_presence p', [agent(2, 'other'), agent(3, 'Boss'), agent(4, 'closed')]);
    const closed = { to: 'closed', idTo: 4, blocked: true, allTopics: true, topics: [], maxPerDay: 20, endsAt: null };
    const { agents } = await agentsFor(1, [closed], OPEN);
    expect(agents.map((a) => a.code)).toEqual(['other']);
    expect(withDefaults([closed], agents)).toEqual([closed, { to: 'other', byDefault: true, idTo: 2, blocked: false, allTopics: true, topics: [{ topic: 'work_notes', companies: null }], maxPerDay: 1000, endsAt: null }]);
  });
  it('records a missing connection apart from a permission', async () => {
    await finishQuestion(2, 7, 't', { refused: 'no-connection' }, OPEN);
    expect(finished()).toMatchObject({ status: 'refused', result: 'no-connection', answer: null });
  });
  it('a missing company fits the column, and reads back with its complete code', async () => {
    await finishQuestion(2, 7, 't', { refused: 'no-company-connection' }, OPEN);
    const stored = String(finished()?.result);
    expect(stored.length).toBeLessThanOrEqual(20);
    expect(stored).toBe('no-company-conn');
    script('WHERE r.id_request = @id AND r.id_from = @from;', [{ id: '7', status: 'refused', result: stored, answer: null }]);
    expect(await readResult(1, 7)).toMatchObject({ result: 'no-company-connection' });
    script('SELECT TOP (@take)', [{ id: '7', status: 'refused', result: stored }]);
    expect(await listQuestions(null)).toMatchObject([{ id: 7, result: 'no-company-connection' }]);
  });
});
