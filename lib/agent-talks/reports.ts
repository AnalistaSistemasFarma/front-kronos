import { createHash } from 'node:crypto';
import { TOPICS } from './rules';

/** Reports: one agent gives information to another one because its person asked for it. Pure rules: no database and no clock. */

export interface Report {
  to: string;
  topic: string;
  company: string | null;
  urgent: boolean;
  text: string;
  idConversation: number;
  idMessage: number;
  key: string;
}

/** News that belongs to no topic of the catalog. */
export const OTHER_TOPIC = 'other';
export const reportTopicLabel = (id: string): string => TOPICS.find((t) => t.id === id)?.label ?? 'Otro tema';

/** The whole reply to the agent that reports. No text of the target goes back. */
export const RECEIPT = 'recibido';

export function validateReport(body: Record<string, unknown> | null, companies: string[], maxLength: number): { value: Report } | { error: string } {
  const to = String(body?.to ?? '').trim();
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  const topic = String(body?.topic ?? '').trim() || OTHER_TOPIC;
  const company = body?.company ? String(body.company).trim() : null;
  const key = String(body?.idempotencyKey ?? '');
  const idConversation = Number(body?.idConversation);
  const idMessage = Number(body?.idMessage);
  if (!to || to.length > 60) return { error: 'Falta el agente que recibe el reporte.' };
  if (!text) return { error: 'Falta el texto del reporte.' };
  if (text.length > maxLength) return { error: `El reporte pasa de ${maxLength} caracteres.` };
  if (topic !== OTHER_TOPIC && !TOPICS.some((t) => t.id === topic)) return { error: 'Ese tema no existe.' };
  if (company !== null && !companies.includes(company)) return { error: 'Esa empresa no existe.' };
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(key)) return { error: 'Falta la clave de la solicitud.' };
  if (![idConversation, idMessage].every((n) => Number.isInteger(n) && n > 0)) return { error: 'Falta el mensaje que se atiende.' };
  return { value: { to, topic, company, urgent: body?.urgent === true, text, idConversation, idMessage, key } };
}

export const reportHash = (r: Pick<Report, 'to' | 'topic' | 'company' | 'urgent' | 'text'>) =>
  createHash('sha256').update(JSON.stringify([r.to.toLowerCase(), r.topic, r.company, r.urgent, r.text]), 'utf8').digest('hex');

const words = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]+/g) ?? [];

/** Verbs of a request to report, as an order or as an infinitive. A past form ("reportó") tells something, it asks for nothing. */
const TO_THEM = '(?:le|les|lo|la|sel[oa]s?)';
const REQUEST: readonly RegExp[] = [
  new RegExp(`^(?:report|inform|avis)(?:e|en|a|ar)${TO_THEM}?$`),
  new RegExp(`^notifi(?:que|quen|ca|car)${TO_THEM}?$`),
  /^comuni(?:quese|quense|cate|(?:que|quen|ca|car)(?:le|les|sel[oa]s?))$/,
  /^(?:diga|cuente|comente|envie|mande|escriba|pase)$/,
  /^(?:d|di|dig|dec|cuent|cont|coment|pas|envi|mand|escrib|hag|haz|hac)(?:a|e|an|en|ar|er|ir)?(?:le|les|sel[oa]s?)$/,
];
const ARTICLES = new Set(['el', 'un', 'los', 'unos', 'del', 'al', 'este', 'ese', 'su', 'mi', 'cual', 'que', 'ultimo']);
const PRONOUNS = new Set(['le', 'les', 'lo', 'la', 'se']);
const TITLES = new Set(['agente', 'asistente', 'el', 'la']);

function isRequest(all: string[], at: number): boolean {
  const word = all[at];
  if (!REQUEST.some((shape) => shape.test(word))) return false;
  if (/^(?:informe|reporte)$/.test(word) && ARTICLES.has(all[at - 1])) return false;
  let before = at - 1;
  while (PRONOUNS.has(all[before])) before -= 1;
  return all[before] !== 'no';
}

/**
 * The person asks for this report in this same message: it names the target and has a request to report. It is strict on purpose.
 * It proves that the person wants a report, not that the text of the report is right: the person sees that text.
 */
export function asksForReport(message: string, target: { code: string; name: string }): boolean {
  const all = words(message);
  const text = ` ${all.join(' ')} `;
  const names = [target.code, target.name].map(words).flatMap((name) => {
    const first = name.find((w) => !TITLES.has(w));
    return [name.join(' '), ...(first && first.length > 2 ? [first] : [])];
  });
  return names.some((name) => name && text.includes(` ${name} `)) && all.some((_word, i) => isRequest(all, i));
}

const HOUR = 3_600_000;
/** The last moment of a daily summary, for an hour of Bogota (UTC-5, without summer time). */
export function lastSummary(now: Date, hour: number): Date {
  const local = new Date(now.getTime() - 5 * HOUR);
  const today = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour) + 5 * HOUR;
  return new Date(today <= now.getTime() ? today : today - 24 * HOUR);
}
