import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A fake driver: each query gets the first script whose text it contains. It proves the decisions, not the behavior of the database. */
const db = vi.hoisted(() => ({ scripts: [] as Array<[string, unknown]>, log: [] as Array<{ text: string; input: Record<string, unknown> }>, commits: 0, rollbacks: 0 }));
vi.mock('../../mssqlPool', () => {
  class Request {
    values: Record<string, unknown> = {};
    input(name: string, _type: unknown, value: unknown) { this.values[name] = value; return this; }
    async query(text: string) {
      db.log.push({ text, input: this.values });
      const found = db.scripts.find(([part]) => text.includes(part))?.[1];
      const sets = (found ?? [[]]) as unknown[][];
      return { recordset: sets[0], recordsets: sets, rowsAffected: [1] };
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
import { claimQuestion, createQuestion, decideCard, readTexts } from '../store';

const SETTINGS = { protectedAgents: ['boss'], people: [], readers: [], textDays: 90, cardHours: 24, timeoutSeconds: 180 };
const ask = { to: 'other', topic: 'sales', company: 'RYAN', question: 'Open orders?', idConversation: 3, idMessage: 4, key: 'abcdefgh' };
const input = { ask, from: 1, to: 2, person: { id: 'u1', name: 'P', email: 'p@example.com' }, refusal: null as string | null };
const NOW = '2030-01-10T12:00:00.000Z';
const row = (extra: object = {}) => ({ now: NOW, id_to: 2, is_blocked: false, all_topics: false, topics_json: '[]', max_per_day: 5, ends_at: null, ...extra });
const script = (part: string, ...sets: unknown[][]) => db.scripts.unshift([part, sets]);
const inserted = () => db.log.find((q) => q.text.includes('INSERT INTO dbo.agent_talk_request'))?.input;
const cardMade = () => db.log.some((q) => q.text.includes('INSERT INTO dbo.agent_talk_card'));

beforeEach(() => {
  db.scripts = []; db.log = []; db.commits = 0; db.rollbacks = 0;
  script('OBJECT_ID', [{ id: 1 }]);
  script('sp_getapplock', [{ held: 0 }]);
  script('LEFT JOIN dbo.agent_talk_permission', [row({ topics_json: null, id_to: null })]);
  script('AS agent, COALESCE', [{ agent: 0, pair: 0, message: 0 }]);
  script('FROM dbo.agent_profile p JOIN', [{ id: 'op' }]);
  script('SELECT c.id_card AS id', [], [{ total: 0 }]);
  script('INSERT INTO dbo.agent_talk_card', [{ id: '30' }]);
  script('INSERT INTO dbo.agent_talk_request', [{ id: '7', status: 'pending', result: null, answer: null }]);
});

describe('createQuestion', () => {
  it('waits for the operator when there is no permission', async () => {
    await createQuestion(input, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'waiting', route: 'card', card: 30, result: null });
    expect(db.commits).toBe(1);
  });
  it('goes directly with a general permission, without a card', async () => {
    script('LEFT JOIN dbo.agent_talk_permission', [row({ id_to: null, all_topics: true })]);
    await createQuestion(input, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'pending', route: 'direct', card: null });
    expect(cardMade()).toBe(false);
  });
  it.each([
    ['a blocked pair', [row({ is_blocked: true })], null, 'blocked'],
    ['personal data with every permission', [row({ id_to: null, all_topics: true })], 'personal-data', 'personal-data'],
  ])('refuses %s without a card', async (_name, rows, refusal, result) => {
    script('LEFT JOIN dbo.agent_talk_permission', rows);
    await createQuestion({ ...input, refusal }, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'refused', result, card: null, question: result === 'personal-data' ? null : ask.question });
    expect(cardMade()).toBe(false);
  });
  it('refuses when no active person answers for the agent', async () => {
    script('FROM dbo.agent_profile p JOIN', []);
    await createQuestion(input, SETTINGS);
    expect(inserted()).toMatchObject({ status: 'refused', result: 'no-operator' });
  });
  it('joins the open card, up to its limit', async () => {
    script('SELECT c.id_card AS id', [{ id: '12', questions: 3 }], [{ total: 1 }]);
    await createQuestion(input, SETTINGS);
    expect(inserted()).toMatchObject({ card: 12 });
    script('SELECT c.id_card AS id', [{ id: '12', questions: 10 }], [{ total: 1 }]);
    await expect(createQuestion(input, SETTINGS)).rejects.toMatchObject({ status: 429 });
    expect(db.rollbacks).toBe(1);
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
    script('AS to_code', [{ ...card, to_code: 'Boss' }]);
    await expect(decideCard('op@example.com', 30, hash, 'always', SETTINGS)).rejects.toMatchObject({ status: 409 });
    script('LEFT JOIN dbo.agent_talk_permission', [row({ is_blocked: true })]);
    await expect(decideCard('op@example.com', 30, hash, 'once', SETTINGS)).rejects.toMatchObject({ status: 409 });
    await decideCard('op@example.com', 30, hash, 'no', SETTINGS);
    expect(decided()).toMatchObject({ choice: 'no' });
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
    expect(await claimQuestion(2)).toMatchObject({ id: 7, token: 't', from: 'asker' });
    expect(refused()).toBeUndefined();
  });
  it('refuses it when the permission ended or the person is not active', async () => {
    script('LEFT JOIN dbo.agent_talk_permission', [row()]);
    expect(await claimQuestion(2)).toBeNull();
    expect(refused()).toMatchObject({ result: 'blocked' });
  });
  it('delivers a question that the operator authorized once, except after a block', async () => {
    script('WITH next AS', [{ ...taken, route: 'card' }]);
    script('LEFT JOIN dbo.agent_talk_permission', [row()]);
    expect(await claimQuestion(2)).not.toBeNull();
    script('LEFT JOIN dbo.agent_talk_permission', [row({ is_blocked: true })]);
    expect(await claimQuestion(2)).toBeNull();
  });
  it('never delivers after the time', async () => {
    await claimQuestion(2);
    expect(db.log.find((q) => q.text.includes('WITH next AS'))?.text).toContain('expires_at > SYSUTCDATETIME()');
  });
});

it('records the reader before it returns the texts, in one transaction', async () => {
  script('INSERT INTO dbo.agent_talk_text_access', [{ question: 'q', answer: 'a', textUntil: NOW }]);
  expect(await readTexts(7, 'reader@example.com')).toMatchObject({ question: 'q' });
  expect(db.log.at(-1)?.input).toMatchObject({ id: 7, reader: 'reader@example.com' });
  expect(db.commits).toBe(1);
});
