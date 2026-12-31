import { describe, expect, it, vi } from 'vitest';
import { companyCode as mcpCode, instanceCompanies as mcpCompanies, mayAnswerNow, mayUseAgents, QUESTION_TOPIC, questionSettings, type PermissionRow } from '../../../mcp/src/proyectos/agentQuestionPolicy';
import { instanceCompanies } from '../../agent-access/companies';
import { companyCode } from '../../agent-access/rules';
import { generalFor, routeOf, type Permission, type TopicGrant } from '../rules';
import { talkSettings } from '../settings';

vi.mock('server-only', () => ({}));

/** The MCP repeats the rule of the topic of projects, because it cannot import the app code. Both sides must decide the same. */
const NOW = new Date('2030-01-10T12:00:00Z');
const ENDS = [null, '2030-02-01T00:00:00.000Z', '2030-01-09T00:00:00.000Z'];
const GRANTS: TopicGrant[][] = [[], [{ topic: QUESTION_TOPIC, companies: null }], [{ topic: QUESTION_TOPIC, companies: ['RYAN'] }], [{ topic: 'sales', companies: null }]];
const pairs: Array<Permission | null> = [null, ...[true, false].flatMap((blocked) => [true, false].flatMap((allTopics) => ENDS.flatMap((endsAt) => GRANTS.map((topics) => ({ idTo: 2, blocked, allTopics, topics, maxPerDay: 20, endsAt })))))];
const generals = pairs.filter((p) => p === null || p.topics.length === 0).map((p) => p && { ...p, idTo: null });
const rowOf = (p: Permission): PermissionRow => ({ id_to: p.idTo, is_blocked: p.blocked, all_topics: p.allTopics, topics_json: JSON.stringify(p.topics), is_live: p.endsAt === null || new Date(p.endsAt) > NOW ? 1 : 0 });

describe('the rule of the MCP for a question about projects', () => {
  it('decides the same as the server for every permission', () => {
    const different: unknown[] = [];
    for (const general of generals) for (const pair of pairs) for (const company of [null, 'RYAN', 'GSS']) for (const open of [true, false]) for (const asked of ['direct', 'card']) {
      const route = routeOf(generalFor(general), pair, QUESTION_TOPIC, company, NOW, open);
      const app = route === 'direct' || (route !== 'blocked' && asked === 'card');
      const rows = [general, pair].filter((p): p is Permission => p !== null).map(rowOf);
      if (mayAnswerNow(rows, asked, company, open) !== app) different.push({ general, pair, company, open, asked, route });
    }
    expect(different).toEqual([]);
  });
  it('gives the same code to each company', () => {
    const names = ['LABORATORIOS RYAN S.A.', 'ONELATAMPHARMA', 'One Latam Onco', 'Farmalógica S.A.', 'GSS', 'KELAB', 'Group X', 'ACME NORTH', '', 'RYANAIR'];
    for (const value of [undefined, '', 'GSS,OLP', 'ACME_NORTH, RYAN', 'bad, code', 'RYAN,RYAN']) {
      expect(mcpCompanies(value)).toEqual(instanceCompanies(value));
      for (const name of names) expect(mcpCode(name, mcpCompanies(value))).toBe(companyCode(name, instanceCompanies(value)));
    }
  });
  it('needs the chat, both agents and the company', () => {
    const rows = [{ id_agent: null, company: 'KELAB' }, { id_agent: 1, company: null }, { id_agent: 2, company: null }];
    expect(mayUseAgents(rows, [1, 2], null, ['KELAB'])).toBe(true);
    expect(mayUseAgents(rows, [1, 2], 'KELAB', ['KELAB'])).toBe(true);
    expect(mayUseAgents(rows, [1, 2], 'RYAN', ['KELAB', 'RYAN'])).toBe(false);
    expect(mayUseAgents(rows, [1, 3], null, ['KELAB'])).toBe(false);
    expect(mayUseAgents(rows.slice(1), [1, 2], null, ['KELAB'])).toBe(false);
  });
  it('reads the same settings', () => {
    const base = { AGENT_TALKS: 'on', AGENT_TALKS_PROTECTED: 'Boss, none', AGENT_TALKS_PEOPLE: 'u1, u2' };
    for (const env of [{}, { AGENT_TALKS: 'on' }, { AGENT_TALKS_PROTECTED: 'none' }, base, { ...base, AGENT_TALKS: 'yes' }, { ...base, AGENT_TALKS_DEFAULT: 'open' }, { ...base, AGENT_TALKS_DEFAULT: 'yes' }]) {
      const app = talkSettings(env);
      expect(questionSettings(env)).toEqual(app && { protectedAgents: app.protectedAgents, people: app.people, openByDefault: app.openByDefault });
    }
  });
});
