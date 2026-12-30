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

const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const words = (text: string): string[] => plain(text).match(/[a-z0-9]+/g) ?? [];
/** "B.O.S.S." is one word. */
// eslint-disable-next-line security/detect-unsafe-regex -- fixed pattern over one message, without nested repetition
const INITIALS = /(?<![a-z0-9])[a-z](?:\. ?[a-z])+(?![a-z0-9])\.?/g;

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
const TITLES = new Set(['agente', 'asistente', 'el', 'la']);

/** A wish: "necesito que Boss sepa". */
const WISH = /^(?:necesit(?:o|amos)|quiero|queremos|importante|interesa)$/;
const KNOW = /^(?:sepa|entere|enterad[oa])$/;
/** After one of these words, a request in the same clause is a prohibition. "No olvide decirle" and "sin falta" are requests. */
const NEGATION = /\b(?:no(?! (?:(?:se )?(?:le |te )?olvid(?:e|es|en)|dej(?:e|es|en) de|dud(?:e|es|en))\b)|nunca|jamas|tampoco|ni|nadie|prohibid[oa]|evit(?:e|en|ar)|sin(?! (?:falta|demora|excusa)\b)|(?<!no )dej(?:e|en|ar) de|(?:vez|lugar) de|(?:por|bajo|en|de) ninguna? (?:motivo|circunstancia|concepto|razon|caso|manera))\b/g;
/** The names after one of these words stay out of the request: "a todos menos a Boss", "a Other, pero no a Boss", "a Other pero Boss no". */
const EXCEPT = /\b(?:excepto|exceptuando|salvo|(?:(?<!mas o )menos|no|ni|nunca|tampoco|ninguna? (?:motivo|circunstancia|concepto|razon|caso|manera))(?= al? )|pero(?= \w+ no | \w+ \w+ no ))/;
/** A clause that starts like this goes on with the one before it: "no quiero, por ningun motivo, que le diga". */
const GOES_ON = /^ *(?:que|ni|por(?! favor\b)|bajo)\b/;

function isRequest(all: string[], at: number): boolean {
  const word = all[at];
  if (KNOW.test(word)) return all.slice(0, at).some((w) => WISH.test(w));
  if (!REQUEST.some((shape) => shape.test(word))) return false;
  return !(/^(?:informe|reporte)$/.test(word) && ARTICLES.has(all[at - 1]));
}

function clausesOf(message: string): string[] {
  const clauses: string[] = [];
  for (const part of plain(message).replace(INITIALS, (m) => `${m.replace(/[. ]/g, '')} `).split(/[.,;:!?¿¡\n]/)) {
    if (clauses.length > 0 && GOES_ON.test(part)) clauses[clauses.length - 1] += ` ${part}`;
    else clauses.push(part);
  }
  return clauses.map((c) => ` ${words(c).join(' ')} `).filter((c) => c.trim());
}

/** The part of a clause before a prohibition or an exception. */
function allowedPart(clause: string): string {
  const requests = (text: string) => { const all = words(text); return all.some((_w, i) => isRequest(all, i)); };
  const at = [...clause.matchAll(NEGATION)].map((m) => m.index).find((i) => requests(clause.slice(i)) || KNOW.test(words(clause.slice(i)).find((w) => KNOW.test(w)) ?? ''));
  const part = at === undefined ? clause : clause.slice(0, at);
  const except = part.search(EXCEPT);
  return except < 0 ? part : part.slice(0, except);
}

/**
 * The person asks for this report in this same message: it names the target and has a request to report. It is strict on purpose.
 * It proves that the person wants a report, not that the text of the report is right: the person sees that text.
 */
export function asksForReport(message: string, target: { code: string; name: string }): boolean {
  const names = [target.code, target.name].map(words).flatMap((name) => {
    const first = name.find((w) => !TITLES.has(w));
    return [name.join(' '), ...(first && first.length > 2 ? [first, [...first].join(' ')] : [])];
  });
  const named = (text: string) => names.some((name) => name && text.includes(` ${name} `));
  const clauses = clausesOf(message).map((clause) => {
    const part = allowedPart(clause);
    const all = words(part);
    return { part, asks: all.some((_word, i) => isRequest(all, i)), clear: clause.match(NEGATION) === null };
  });
  return clauses.some((c) => c.asks) && clauses.some((c) => (c.asks || c.clear) && named(c.part));
}

const HOUR = 3_600_000;
/** The last moment of a daily summary, for an hour of Bogota (UTC-5, without summer time). */
export function lastSummary(now: Date, hour: number): Date {
  const local = new Date(now.getTime() - 5 * HOUR);
  const today = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour) + 5 * HOUR;
  return new Date(today <= now.getTime() ? today : today - 24 * HOUR);
}
