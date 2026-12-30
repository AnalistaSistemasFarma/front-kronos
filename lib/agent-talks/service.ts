import 'server-only';
import { createHmac } from 'node:crypto';
import { instanceCompanies } from '../agent-access/companies';
import { getChatAccess } from '../chat/access';
import type { ChatAgentIdentity } from '../chat/agent-auth';
import { hideSecrets } from '../chat/hide-secrets';
import { personOfTurn } from '../chat/person-context';
import { hasPersonalData } from './personal-data';
import { MAX_ANSWER, validateAsk } from './rules';
import type { TalkSettings } from './settings';
import { claimQuestion, createQuestion, findAgent, finishQuestion, TalkError, type Delivery, type Outcome, type TalkResult } from './store';

/** The rules around the store: who asks, for which person, and what never travels. */

/** Null when this person may not use both agents. */
async function agentsOf(email: string, ids: number[]): Promise<boolean> {
  const access = await getChatAccess(email);
  return access.canUseChat && ids.every((id) => access.agents.some((a) => a.idAgent === id));
}

export async function ask(agent: ChatAgentIdentity, body: Record<string, unknown> | null, settings: TalkSettings): Promise<TalkResult> {
  const input = validateAsk(body, instanceCompanies());
  if ('error' in input) throw new TalkError(input.error, 400);
  const value = input.value;
  // The person is the author of the message that the agent serves. Nothing in the request can name another person.
  const person = await personOfTurn(agent, value.idConversation, value.idMessage);
  if (!person) throw new TalkError('No autorizado: no pude comprobar quién le escribe.', 403);
  // Everybody in a project reads its threads, and the answer is only for what one person may see.
  if (person.idProject !== null) throw new TalkError('Las preguntas a otros agentes solo funcionan en el chat directo.', 403);
  if (!settings.people.includes(person.id)) throw new TalkError('Esta función todavía no está disponible para esta persona.', 403);
  const target = await findAgent(value.to);
  if (!target || target.id === agent.idAgent) throw new TalkError('No puede preguntarle a ese agente.', 403);

  const refusal = settings.protectedAgents.includes(target.code.toLowerCase()) ? 'blocked'
    : hasPersonalData(value.question) ? 'personal-data'
    : !(await agentsOf(person.email, [agent.idAgent, target.id])) ? 'person' : null;
  const question = hideSecrets(value.question);
  return createQuestion({ ask: { ...value, to: target.code, question }, from: agent.idAgent, to: target.id, person, refusal }, settings);
}

/** The next question for this agent, signed with the key that both sides already know. */
export async function nextFor(agent: ChatAgentIdentity, key: string, settings: TalkSettings): Promise<{ payload: string; signature: string } | null> {
  if (settings.protectedAgents.includes(agent.code.toLowerCase())) return null;
  const found = await claimQuestion(agent.idAgent);
  if (!found) return null;
  const allowed = settings.people.includes(found.person.id) && (await agentsOf(found.person.email, [agent.idAgent, found.idFrom]));
  if (!allowed) {
    await finishQuestion(agent.idAgent, found.id, found.token, { refused: 'person' });
    return null;
  }
  const payload = JSON.stringify(delivery(found));
  return { payload, signature: createHmac('sha256', key).update(payload, 'utf8').digest('hex') };
}

const delivery = (d: Delivery) => ({
  v: 1, id: d.id, token: d.token, from: d.from, from_name: d.fromName, to: d.to, person: d.person, topic: d.topic, company: d.company,
  question: d.question, route: d.route, at: d.at, expires_at: d.expiresAt,
});

/** Codes that the agent that answers can give. The other ones belong to the server. */
const REFUSALS = ['person', 'personal-data', 'topic', 'limit'];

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
