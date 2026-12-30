/**
 * The chat message that tells a reader about reports. It has only a reference: who reported and the numbers. The text of a report
 * stays in its own table, and the chat reads it from there each time. No node modules: the browser loads this file.
 */

export interface Noticed { id: number; fromName: string; person: string; urgent: boolean }

/** One report as the thread shows it. text null: its time ended, or it is hidden. */
export interface NoticeReport extends Noticed { topicLabel: string; company: string | null; text: string | null; hidden: boolean; at: string }
export interface ReportNotice { idMessage: number; kind: 'new' | 'summary'; reports: NoticeReport[] }

const join = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`);
/** A name is text of a person: it must not become Markdown or a link. */
const safe = (name: string) => name.replace(/\s+/g, ' ').trim().replace(/[\\`*_{}[\]<>#|~@]/g, '\\$&');
const numbers = (reports: Noticed[]) => `${reports.length === 1 ? 'Reporte' : 'Reportes'} ${join(reports.map((r) => String(r.id)))}.`;

export function noticeText(reports: Noticed[], kind: 'new' | 'summary'): string {
  if (kind === 'summary') return `Resumen de reportes: ${reports.length}. ${numbers(reports)}`;
  const agents = join([...new Set(reports.map((r) => safe(r.fromName)))]);
  if (reports.length === 1) return `${reports[0].urgent ? 'Reporte urgente' : 'Nuevo reporte'} de ${agents}, enviado por ${safe(reports[0].person)}. ${numbers(reports)}`;
  const urgent = reports.filter((r) => r.urgent).length;
  return `${reports.length} reportes nuevos de ${agents}${urgent ? `, ${urgent} ${urgent === 1 ? 'urgente' : 'urgentes'}` : ''}. ${numbers(reports)}`;
}

/** What the person that sent a report sees. Each state comes from the stored records. */
export type Delivery = 'told' | 'waiting' | 'late' | 'expired' | 'no-reader' | 'personal-data' | 'refused';
export interface SentReport { id: number; idMessage: number; toName: string; topicLabel: string; at: string; state: Delivery; seenAt: string | null }

export function deliveryText({ toName: to, state }: Pick<SentReport, 'toName' | 'state'>): { title: string; detail: string | null; receipt: string } {
  const of = (title: string, detail: string | null) => ({ title, detail, receipt: detail ? `${title}. ${detail}` : title });
  switch (state) {
    case 'told': return of(`${to} recibió su reporte y ya le avisó a su operador`, null);
    case 'waiting': return of(`${to} recibió su reporte`, 'Falta el aviso a su operador. Sale en unos minutos.');
    case 'late': return of(`${to} recibió su reporte`, 'El aviso a su operador tarda más de lo normal. SynerLink lo intenta de nuevo.');
    // The time of the notices ended: nothing tries again.
    case 'expired': return of('No se pudo entregar', `El aviso al operador de ${to} no salió en 3 días. El reporte está guardado.`);
    case 'no-reader': return of('No se pudo entregar', `${to} no tiene un operador que pueda recibir este reporte.`);
    case 'personal-data': return of('No se pudo entregar', 'El reporte contiene datos personales protegidos.');
    default: return of('No se pudo entregar', 'Usted no tiene acceso a esa información.');
  }
}

/** One line for each agent that asked. Without the question and without the answer. */
export function answeredText(answers: Array<{ fromName: string; topicLabel: string }>): string {
  const topics = new Map<string, Set<string>>();
  for (const a of answers) topics.set(a.fromName, (topics.get(a.fromName) ?? new Set()).add(a.topicLabel));
  return [...topics].map(([name, labels]) => `${safe(name)} me preguntó por ${join([...labels])} y le respondí.`).join('\n\n');
}

const ANSWERED = /^[^\n]{1,160} me preguntó por [^\n]{1,400} y le respondí\.(?:\n\n|$)/;
const START = /^(?:Nuevo reporte de |Reporte urgente de |\d+ reportes nuevos de |Resumen de reportes: \d)/;
const END = /\bReportes? \d[\d, y]*\.$/;
/** Only a hint to ask the server. The records say which messages are notices, because an agent can write the same words. */
export const looksLikeNotice = (body: string) => (START.test(body) && END.test(body)) || ANSWERED.test(body);
