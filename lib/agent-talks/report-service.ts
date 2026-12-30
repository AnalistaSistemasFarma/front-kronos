import 'server-only';
import { instanceCompanies } from '../agent-access/companies';
import type { ChatAgentIdentity } from '../chat/agent-auth';
import { hideSecrets } from '../chat/hide-secrets';
import { personOfTurn } from '../chat/person-context';
import { deliveryText } from './notice-text';
import { noticesInstalled, sentReports, tellReaders } from './notices';
import { hasPersonalData } from './personal-data';
import { createReport, listenersOf, readReports, untold, type ReceivedReport } from './report-store';
import { asksForReport, lastSummary, RECEIPT, reportTopicLabel, validateReport } from './reports';
import { companiesFor } from './service';
import { readersOf, receivers, reportersFor, type TalkSettings } from './settings';
import { findAgent, TalkError, type AgentRef } from './store';
import { textOfPerson } from './turn';

/** The rules around the reports: who sends them, when, and who hears them. */

const labelled = (r: ReceivedReport) => ({ ...r, topicLabel: reportTopicLabel(r.topic) });

/** Stores a report that the person asked for in the message that the agent serves. Returns a fixed receipt and the exact stored text. */
export async function report(agent: ChatAgentIdentity, body: Record<string, unknown> | null, settings: TalkSettings) {
  const input = validateReport(body, instanceCompanies(), settings.reportLength);
  if ('error' in input) throw new TalkError(input.error, 400);
  const value = input.value;
  const person = await personOfTurn(agent, value.idConversation, value.idMessage);
  if (!person) throw new TalkError('No autorizado: no pude comprobar quién le escribe.', 403);
  if (person.idProject !== null) throw new TalkError('Los reportes a otros agentes solo funcionan en el chat directo.', 403);
  const target = await findAgent(value.to);
  const reporters = target && target.id !== agent.idAgent ? reportersFor(settings, agent.code, target.code) : [];
  if (!target || reporters.length === 0) throw new TalkError('Ese agente no recibe reportes.', 403);
  if (!reporters.includes(person.id)) throw new TalkError(`Esta persona no está autorizada para reportar a ${target.name}.`, 403);
  const written = await textOfPerson(value.idConversation, value.idMessage);
  if (written === null) throw new TalkError('Un reporte solo sale de un mensaje actual que la persona escribió o dictó.', 403);
  if (!asksForReport(written, target)) throw new TalkError(`La persona debe pedir el reporte en este mismo mensaje y nombrar a ${target.name}.`, 403);

  // The person does not need access to the target: a report only goes in, and nothing comes back.
  const companies = await companiesFor(person.email, [agent.idAgent]);
  const refusal = hasPersonalData(value.text) ? 'personal-data' : companies === null || (value.company !== null && !companies.includes(value.company)) ? 'person' : null;
  const stored = await createReport({ report: { ...value, to: target.code, text: hideSecrets(value.text) }, from: agent.idAgent, to: target.id, person, refusal }, settings);
  const receipt = stored.status === 'received' ? await tellNow(target, person.id, stored.id, settings) : null;
  return {
    id: stored.id, status: stored.status, result: stored.result, receipt, text: stored.text,
    to: target.name, topicLabel: reportTopicLabel(value.topic), company: value.company, urgent: value.urgent,
  };
}

/** The receipt says what really happened with the notice. The report is stored: if the notice fails now, the next round tells it. */
async function tellNow(target: AgentRef, person: string, id: number, settings: TalkSettings): Promise<string> {
  try {
    if (!(await noticesInstalled())) return RECEIPT;
    await tellReaders(target, settings);
    const [sent] = await sentReports({ person, id }, settings);
    if (sent) return deliveryText(sent).receipt;
  } catch (error) {
    console.error('[agent-talks] a report was not told, it comes again:', error);
  }
  return RECEIPT;
}

const receives = (agent: ChatAgentIdentity, settings: TalkSettings) => receivers(settings).includes(agent.code.toLowerCase());

/** The reports that the person of this turn can see. */
export async function reportsFor(agent: ChatAgentIdentity, idConversation: number, idMessage: number, before: number | null, settings: TalkSettings) {
  if (!receives(agent, settings)) throw new TalkError('Este agente no recibe reportes.', 403);
  const person = await personOfTurn(agent, idConversation, idMessage);
  if (!person || person.idProject !== null || !readersOf(settings, agent.code).includes(person.id)) throw new TalkError('No autorizado para leer los reportes.', 403);
  const companies = await companiesFor(person.email, [agent.idAgent]);
  if (companies === null) throw new TalkError('No autorizado para leer los reportes.', 403);
  return (await readReports(agent.idAgent, person.id, companies, before)).map(labelled);
}

/**
 * What the agent must tell now, by conversation. The server writes the notices itself when their table exists: then this call only makes
 * a round, and the agent has nothing to tell.
 */
export async function dueReports(agent: ChatAgentIdentity, settings: TalkSettings, now = new Date()) {
  if (!receives(agent, settings) || readersOf(settings, agent.code).length === 0) return [];
  if (await noticesInstalled()) {
    await tellReaders({ id: agent.idAgent, code: agent.code, name: agent.displayName }, settings, now);
    return [];
  }
  const summary = lastSummary(now, settings.reportHour);
  const due: Array<{ idConversation: number; urgent: boolean; reports: ReturnType<typeof labelled>[] }> = [];
  for (const listener of await listenersOf(agent.idAgent, readersOf(settings, agent.code))) {
    const companies = await companiesFor(listener.email, [agent.idAgent]);
    if (companies === null) continue;
    const found = (await untold(agent.idAgent, listener.id, companies, summary)).map(labelled);
    for (const urgent of [true, false]) {
      const reports = found.filter((r) => r.urgent === urgent);
      if (reports.length > 0) due.push({ idConversation: listener.idConversation, urgent, reports });
    }
  }
  return due;
}
