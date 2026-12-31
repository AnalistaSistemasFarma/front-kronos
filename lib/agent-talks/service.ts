import 'server-only';
import { createHmac } from 'node:crypto';
import { instanceCompanies } from '../agent-access/companies';
import { companyCode } from '../agent-access/rules';
import { getChatAccess } from '../chat/access';
import type { ChatAgentIdentity } from '../chat/agent-auth';
import { hideSecrets } from '../chat/hide-secrets';
import { personOfTurn } from '../chat/person-context';
import { hasPersonalData } from './personal-data';
import { MAX_ANSWER, validateAsk } from './rules';
import type { TalkSettings } from './settings';
import { claimQuestion, createQuestion, findAgent, finishQuestion, lateResults, TalkError, type Delivery, type LateResult, type Outcome, type TalkResult } from './store';
import { isCurrentMessage } from './turn';

/** The rules around the store: who asks, for which person, and what never travels. */

/** The companies of a person who can use all these agents. null: this person cannot. */
export async function companiesFor(email: string, ids: number[]): Promise<string[] | null> {
  const access = await getChatAccess(email);
  if (!access.canUseChat || !ids.every((id) => access.agents.some((a) => a.idAgent === id))) return null;
  const all = instanceCompanies();
  return access.companies.map((c) => companyCode(c.companyName, all)).filter((code): code is string => Boolean(code));
}

/** This person can use both agents and works in the company of the question. */
async function mayUse(email: string, ids: number[], company: string | null): Promise<boolean> {
  const companies = await companiesFor(email, ids);
  return companies !== null && (company === null || companies.includes(company));
}

export async function ask(agent: ChatAgentIdentity, body: Record<string, unknown> | null, settings: TalkSettings): Promise<TalkResult> {
  const input = validateAsk(body, instanceCompanies());
  if ('error' in input) throw new TalkError(input.error, 400);
  const value = input.value;
  // The person is the author of the message that the agent serves. Nothing in the request can name another person.
  const person = await personOfTurn(agent, value.idConversation, value.idMessage);
  if (!person) throw new TalkError('No autorizado: no pude comprobar quién le escribe.', 403);
  if (!(await isCurrentMessage(value.idConversation, value.idMessage))) throw new TalkError('Ese mensaje ya no es el actual.', 403);
  // Everybody in a project reads its threads, and the answer is only for what one person may see.
  if (person.idProject !== null) throw new TalkError('Las preguntas a otros agentes solo funcionan en el chat directo.', 403);
  if (!settings.people.includes(person.id)) throw new TalkError('Esta función todavía no está disponible para esta persona.', 403);
  const target = await findAgent(value.to);
  if (!target || target.id === agent.idAgent) throw new TalkError('No puede preguntarle a ese agente.', 403);

  const refusal = hasPersonalData(value.question) ? 'personal-data'
    : settings.protectedAgents.includes(target.code.toLowerCase()) ? 'blocked'
    : !(await mayUse(person.email, [agent.idAgent, target.id], value.company)) ? 'person' : null;
  const question = hideSecrets(value.question);
  return createQuestion({ ask: { ...value, to: target.code, question }, from: agent.idAgent, to: target.id, person, refusal }, settings);
}

/** The next question for this agent, signed with the key that both sides already know. */
export async function nextFor(agent: ChatAgentIdentity, key: string, settings: TalkSettings): Promise<{ payload: string; signature: string } | null> {
  if (settings.protectedAgents.includes(agent.code.toLowerCase())) return null;
  const found = await claimQuestion(agent.idAgent, settings);
  if (!found) return null;
  const allowed = settings.people.includes(found.person.id) && (await mayUse(found.person.email, [agent.idAgent, found.idFrom], found.company));
  if (!allowed) {
    await finishQuestion(agent.idAgent, found.id, found.token, { refused: 'person' }, settings);
    return null;
  }
  const payload = JSON.stringify(delivery(found));
  return { payload, signature: createHmac('sha256', key).update(payload, 'utf8').digest('hex') };
}

const delivery = (d: Delivery) => ({
  v: 1, id: d.id, token: d.token, from: d.from, from_name: d.fromName, to: d.to, person: d.person, topic: d.topic, company: d.company,
  question: d.question, route: d.route, at: d.at, expires_at: d.expiresAt,
});

/** The late results for the agent that asked. The access of the person counts at the moment of the delivery, not only when the question left. */
export async function lateFor(agent: ChatAgentIdentity, settings: TalkSettings): Promise<LateResult[]> {
  const found = await lateResults(agent.idAgent);
  return Promise.all(found.map(async ({ person, idTo, company, ...item }) => {
    if (item.status !== 'answered') return item;
    const allowed = person.active && settings.people.includes(person.id) && (await mayUse(person.email, [agent.idAgent, idTo], company));
    return allowed ? item : { ...item, status: 'refused', result: 'person', answer: null };
  }));
}

/** Codes that the agent that answers can give. The other ones belong to the server. `no-connection`: it has no tool or access for the topic, so it is not a permission. `no-company-connection`: it has the topic, not that company. */
const REFUSALS = ['person', 'personal-data', 'topic', 'limit', 'stopped', 'no-connection', 'no-company-connection'];

export function outcomeOf(body: Record<string, unknown> | null): Outcome {
  if (typeof body?.answer === 'string' && body.answer.trim()) {
    // It checks the whole text before the cut: a long text must not hide personal data at its end.
    if (hasPersonalData(body.answer)) return { refused: 'personal-data' };
    const text = hideSecrets(body.answer.trim());
    return { answer: text.length > MAX_ANSWER ? `${text.slice(0, MAX_ANSWER)} [...]` : text };
  }
  if (REFUSALS.includes(String(body?.refused))) return { refused: String(body?.refused) };
  return { failed: true };
}
