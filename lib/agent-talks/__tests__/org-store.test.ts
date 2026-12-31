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

import { orgVersion } from '../org-rules';
import { readOrg, saveOrg } from '../org-store';
import { CHART_LOCK, createQuestion } from '../store';

const SETTINGS = { protectedAgents: ['boss'], openByDefault: false, people: [], readers: [], editors: ['u1'], textDays: 90, timeoutSeconds: 180, generalPerMessage: 10, reports: {}, reportReaders: {}, reportsPerDay: 2, reportLength: 2000, reportHour: 17, pushEveryReport: false, tellAnswers: false };
const NOW = '2030-01-10T12:00:00.000Z';
const agent = (id: number, code: string, more: object = {}) => ({ id, code, name: code.toUpperCase(), avatarUrl: null, avatarAt: null, operator: null, area: null, known: 1, connected: 1, now: NOW, ...more });
const AGENTS = [agent(1, 'boss'), agent(2, 'a', { operator: ' Person One ', area: 'Compras' }), agent(3, 'b', { connected: 0 }), agent(4, 'waiting', { known: 0 })];
const row = { from_code: 'boss', to_code: 'a', id_to: 2, is_blocked: false, all_topics: true, topics_json: '[]', max_per_day: 50, ends_at: null };
const LINK = { agent: 'a', boss: 'boss', agentName: 'A', bossName: 'BOSS' };
const COMPANIES = [{ agent: 'a', company: 'GSS ', total: 3 }, { agent: 'a', company: 'RYAN', total: 3 }];
const permission = { from: 'boss', to: 'a', idTo: 2, blocked: false, allTopics: true, topics: [], maxPerDay: 50, endsAt: null };
const version = orgVersion({ bosses: { a: 'boss' }, permissions: [permission] });
const script = (part: string, ...sets: unknown[][]) => db.scripts.unshift([part, sets]);
const line = (from: string, to: string, more: object = {}) => ({ from, to, open: true, allTopics: true, topics: [], maxPerDay: null, endsAt: null, ...more });
const save = (body: object) => saveOrg({ version, bosses: [], lines: [], ...body }, SETTINGS, ['RYAN'], 'admin@example.com');
const written = (table: string) => db.log.filter((q) => q.text.includes(`UPDATE ${table}`)).map((q) => q.input);

beforeEach(() => {
  db.scripts = []; db.log = []; db.commits = 0; db.rollbacks = 0; db.affected = () => 1;
  script('OBJECT_ID', [{ id: 1 }]);
  script('sp_getapplock', [{ held: 0 }]);
  script('SELECT id_agent AS id, code FROM dbo.agent', AGENTS.map(({ id, code }) => ({ id, code })));
  script('DECLARE @area', AGENTS, [row], [LINK], COMPANIES);
});

describe('readOrg', () => {
  it('shows the agents that connected, with their people and lines', async () => {
    const org = await readOrg(SETTINGS);
    expect(org.agents.map((a) => a.code)).toEqual(['boss', 'a', 'b']);
    expect(org.agents[0]).toMatchObject({ canReceive: false, connected: true });
    expect(org.agents[1]).toMatchObject({ operator: 'Person One', area: 'Compras' });
    expect(org).toMatchObject({ version, bosses: { a: 'boss' }, lines: [{ from: 'boss', to: 'a', maxPerDay: 50 }] });
  });
  it('shows neither a row for every agent nor a closed one as a line', async () => {
    script('DECLARE @area', AGENTS, [{ ...row, to_code: null, id_to: null }, { ...row, is_blocked: true }, { ...row, to_code: 'b', id_to: 3, ends_at: '2030-01-01T00:00:00.000Z' }], []);
    expect((await readOrg(SETTINGS)).lines).toEqual([]);
  });
  it('shows the registered companies, the main one first, and only as information', async () => {
    const org = await readOrg(SETTINGS);
    expect(org.agents[1]).toMatchObject({ companies: ['GSS', 'RYAN'], allCompanies: false });
    expect(org.agents[2]).toMatchObject({ companies: [], allCompanies: false });
    script('DECLARE @area', AGENTS, [row], [LINK], COMPANIES.map((c) => ({ ...c, total: 2 })));
    const all = await readOrg(SETTINGS);
    expect(all.agents[1].allCompanies).toBe(true);
    expect([all.version, all.lines]).toEqual([org.version, org.lines]);
    expect(db.log.find((q) => q.text.includes('dbo.agent_company'))?.text).toContain('ORDER BY ac.is_primary DESC');
  });
  it('says which directions a person closed', async () => {
    script('DECLARE @area', AGENTS, [{ ...row, is_blocked: true }, { ...row, to_code: null, id_to: null, is_blocked: true }, { ...row, from_code: 'a', to_code: 'waiting', is_blocked: true }], [LINK]);
    expect((await readOrg(SETTINGS)).blocked).toEqual([{ from: 'boss', to: 'a' }]);
  });
  it('never sends the address of the person that changed a line', async () => {
    const entry = { from: 'A', to: 'B', before_json: null, after_json: JSON.stringify(permission), by: null, installed: 0, at: NOW };
    script('FROM dbo.agent_talk_log', [{ ...entry, installed: 1 }, entry, { ...entry, by: ' Person ' }, { ...entry, after_json: '{', by: 'X' }]);
    const { history } = await readOrg(SETTINGS);
    expect(history.map((h) => h.by)).toEqual(['Instalación', 'Persona no disponible', 'Person']);
    expect(history[0]).toEqual({ at: NOW, by: 'Instalación', text: 'A le puede preguntar a B. Todos los temas, sin vencimiento' });
  });
  it('says that it is not installed', async () => {
    script('OBJECT_ID', [{ id: null }]);
    await expect(readOrg(SETTINGS)).rejects.toMatchObject({ status: 503 });
    await expect(save({ lines: [line('a', 'b')] })).rejects.toMatchObject({ status: 503 });
  });
});

describe('saveOrg', () => {
  it('writes the hierarchy and the lines together, with the person of the session', async () => {
    await save({ bosses: [{ agent: 'b', boss: 'a' }], lines: [line('a', 'b'), { from: 'boss', to: 'a', open: false }] });
    expect(written('dbo.agent_hierarchy')).toMatchObject([{ agent: 3, boss: 2, actor: 'admin@example.com' }]);
    expect(written('dbo.agent_talk_permission')).toMatchObject([{ from: 2, to: 3, blocked: false, all: true, limit: 20 }, { from: 1, to: 2, blocked: true, limit: 50 }]);
    expect(db.log.filter((q) => q.text.includes('INSERT INTO dbo.agent_talk_log'))).toHaveLength(3);
    expect([db.commits, db.rollbacks]).toEqual([1, 0]);
  });
  it('a place in the hierarchy opens no line', async () => {
    await save({ bosses: [{ agent: 'b', boss: 'boss' }] });
    expect(written('dbo.agent_talk_permission')).toEqual([]);
  });
  it('takes the lock of the chart first, and then the agents in order', async () => {
    await save({ lines: [line('b', 'a'), { from: 'boss', to: 'a', open: false }] });
    const locks = db.log.filter((q) => q.text.includes('sp_getapplock')).map((q) => Object.values(q.input).join());
    expect(locks).toHaveLength(3);
    expect(locks[0]).toContain(String(CHART_LOCK));
    expect(locks[1]).toMatch(/1/);
    expect(locks[2]).toMatch(/3/);
  });
  it('saves nothing over the work of another person', async () => {
    await expect(save({ version: 'old', lines: [line('a', 'b')] })).rejects.toMatchObject({ status: 409 });
    expect([written('dbo.agent_talk_permission'), db.commits, db.rollbacks]).toEqual([[], 0, 1]);
  });
  it('names the inactive agent that closes a circle', async () => {
    const links = [LINK, { agent: 'gone', boss: 'b', agentName: 'Gone Agent', bossName: 'B' }, { agent: 'boss', boss: 'gone', agentName: 'BOSS', bossName: 'Gone Agent' }];
    script('DECLARE @area', AGENTS, [row], links);
    const current = orgVersion({ bosses: { a: 'boss', gone: 'b', boss: 'gone' }, permissions: [permission] });
    await expect(save({ version: current, bosses: [{ agent: 'b', boss: 'a' }] })).rejects.toMatchObject({ status: 400, message: expect.stringContaining('Gone Agent') });
    expect(written('dbo.agent_hierarchy')).toEqual([]);
  });
  it('one wrong change stops all of them', async () => {
    await expect(save({ bosses: [{ agent: 'b', boss: 'a' }], lines: [line('a', 'boss')] })).rejects.toMatchObject({ status: 400 });
    expect([written('dbo.agent_hierarchy'), db.commits, db.rollbacks]).toEqual([[], 0, 1]);
  });
});

/** The function of the person and the line of the agent are two doors. Each one can only close. */
describe('the function of the person and the line', () => {
  const ask = { to: 'b', topic: 'sales', company: 'RYAN', question: 'Open orders?', idConversation: 3, idMessage: 4, key: 'abcdefgh' };
  const pair = (more: object) => ({ now: NOW, from_code: 'a', id_to: 3, is_blocked: false, all_topics: true, topics_json: '[]', max_per_day: 5, ends_at: null, ...more });
  it.each([
    ['both', null, pair({}), 'pending', null],
    ['the line without the function', 'person', pair({}), 'refused', 'person'],
    ['the function without the line', null, pair({ id_to: null, topics_json: null, all_topics: false }), 'refused', 'blocked'],
    ['the function with a closed line', null, pair({ is_blocked: true }), 'refused', 'blocked'],
  ])('%s', async (_name, refusal, permissionRow, status, result) => {
    script('LEFT JOIN dbo.agent_talk_permission', [permissionRow]);
    script('AS refused_tries', [{ day: 0, message: 0 }]);
    script('AS agent, COALESCE', [{ agent: 0, pair: 0, message: 0 }]);
    script('AS working', [{ working: 0 }]);
    script('AS connected', [{ connected: 1 }]);
    script('INSERT INTO dbo.agent_talk_request', [{ id: '7', status, result, answer: null }]);
    await createQuestion({ ask, from: 2, to: 3, person: { id: 'u1', name: 'P', email: 'p@example.com' }, refusal }, SETTINGS);
    expect(db.log.find((q) => q.text.includes('INSERT INTO dbo.agent_talk_request'))?.input).toMatchObject({ status, result });
  });
});

describe('open by default', () => {
  const OPEN = { ...SETTINGS, openByDefault: true };
  it('lists the pairs without a row, never to a protected agent', async () => {
    expect((await readOrg(OPEN)).defaults).toEqual({ boss: ['b'], a: ['b'], b: ['a'] });
    expect(await readOrg(SETTINGS)).not.toHaveProperty('defaults');
  });
  it('any stored row replaces the default, also a block and a permission that ended', async () => {
    script('DECLARE @area', AGENTS, [row, { ...row, from_code: 'a', to_code: 'b', id_to: 3, ends_at: '2030-01-01T00:00:00.000Z' }, { ...row, from_code: 'b', is_blocked: true }], [LINK]);
    expect((await readOrg(OPEN)).defaults).toEqual({ boss: ['b'], a: [], b: [] });
  });
  it('an unlimited permission with the limit of the default is the default, and any other one is a line', async () => {
    script('DECLARE @area', AGENTS, [row, { ...row, from_code: 'a', to_code: 'b', id_to: 3, max_per_day: 1000 }], [LINK]);
    const open = await readOrg(OPEN);
    expect(open.defaults).toEqual({ boss: ['b'], a: ['b'], b: ['a'] });
    expect(open.lines).toMatchObject([{ from: 'boss', to: 'a' }]);
    expect((await readOrg(SETTINGS)).lines).toHaveLength(2);
    script('DECLARE @area', AGENTS, [row, { ...row, from_code: 'a', to_code: 'b', id_to: 3, max_per_day: 20 }], [LINK]);
    expect((await readOrg(OPEN)).lines).toMatchObject([{ from: 'boss', to: 'a' }, { from: 'a', to: 'b', maxPerDay: 20 }]);
  });
  it('the history says a block and a return to the default', async () => {
    const entry = { from: 'A', to: 'B', before_json: null, by: 'Person', installed: 0, at: NOW };
    const wide = { ...permission, maxPerDay: 1000 };
    script('FROM dbo.agent_talk_log', [{ ...entry, after_json: JSON.stringify(wide) }, { ...entry, after_json: JSON.stringify({ ...wide, blocked: true }) }]);
    expect((await readOrg(OPEN)).history.map((h) => h.text)).toEqual(['Vuelve a Abierto por defecto: A le puede preguntar a B', 'Se bloqueó: A le puede preguntar a B']);
  });
  it('opening a blocked pair again stores no limit', async () => {
    const shut = { ...row, from_code: 'a', to_code: 'b', id_to: 3, is_blocked: true, all_topics: false };
    script('DECLARE @area', AGENTS, [row, shut], [LINK]);
    const { version: now } = await readOrg(OPEN);
    await saveOrg({ version: now, bosses: [], lines: [line('a', 'b', { maxPerDay: 1000, unblock: true })] }, OPEN, ['RYAN'], 'admin@example.com');
    expect(written('dbo.agent_talk_permission')).toMatchObject([{ from: 2, to: 3, blocked: false, all: true, limit: 1000 }]);
    expect(db.log.some((q) => q.text.includes('INSERT INTO dbo.agent_talk_log'))).toBe(true);
  });
  it('closing one of them writes a block', async () => {
    await saveOrg({ version, bosses: [], lines: [{ from: 'a', to: 'b', open: false }] }, OPEN, ['RYAN'], 'admin@example.com');
    expect(written('dbo.agent_talk_permission')).toMatchObject([{ from: 2, to: 3, blocked: true, limit: 1000 }]);
  });
});
