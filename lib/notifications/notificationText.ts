/**
 * Splits the stored texts of a bell notification into what the panel shows: the subject first, then
 * what happened (2026-12-28). The table only keeps `title` and `body`, so the parts are read from
 * the wording of each sender (lib/notificationEvents.js, lib/orion, lib/sgc, lib/invoices…).
 * A wording that is not recognised keeps the present texts: title as subject, body as detail.
 */
import { brandName } from '../brand/config';

export type NotificationIconName =
  | 'sign' | 'validate' | 'correct' | 'done' | 'cancelled' | 'request' | 'activity' | 'due'
  | 'ticket' | 'invoice' | 'purchase' | 'mention' | 'document' | 'reading' | 'alert' | 'general';

export interface NotificationParts {
  /** What it is about: name of the request, document, project… */
  subject: string;
  /** What happened, in a few words. Null when the wording is unknown. */
  event: string | null;
  /** Free text of the notice: a comment, a reason, the whole body when the wording is unknown. */
  detail: string | null;
  /** Number of the request or ticket («#4821»). */
  reference: string | null;
  icon: NotificationIconName;
  /** The person has something to do: the event is drawn stronger. */
  action: boolean;
}

type PartsFound = Partial<NotificationParts> & { subject: string; event: string };
type Rule = [title: RegExp, read: (body: string, title: RegExpMatchArray) => PartsFound | null];

const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const ref = (id: string | undefined) => (id ? `#${id}` : null);
const requestName = (id: string) => `Solicitud #${id}`;

/** «Actividad asignada · <brand>» → «Actividad asignada». */
function withoutSender(title: string): string {
  for (const sender of [brandName(), 'SynerLink', 'Mesa de ayuda']) {
    if (title.endsWith(` · ${sender}`)) return title.slice(0, -sender.length - 3).trim();
  }
  return title;
}

/** Text before and after the first `mark`; null without it. */
function cut(text: string, mark: string): [string, string] | null {
  const at = text.indexOf(mark);
  return at < 0 ? null : [text.slice(0, at), text.slice(at + mark.length)];
}

/** `#12` at the start (after `prefix`) and what follows it. */
function leading(text: string, prefix = ''): { id: string; rest: string } | null {
  if (!text.startsWith(prefix)) return null;
  const id = text.slice(prefix.length).match(/^#(\d+)/)?.[1];
  return id ? { id, rest: text.slice(prefix.length + id.length + 1) } : null;
}

/** `#12 — Subject`, `#12 · Task — Subject`, with any words before the number. */
function numbered(body: string): { id: string; task: string | null; subject: string } | null {
  const head = leading(body.slice(Math.max(0, body.indexOf('#'))));
  const parts = head && cut(head.rest, ' — ');
  if (!parts || !parts[1] || (parts[0] && !parts[0].startsWith(' · '))) return null;
  return { id: head.id, task: parts[0].slice(3) || null, subject: parts[1] };
}

/** `Solicitud #12 · anything`. */
function requestBody(body: string): { id: string; rest: string | null } | null {
  const head = leading(body, 'Solicitud ');
  if (!head || (head.rest && !head.rest.startsWith(' · '))) return null;
  return { id: head.id, rest: head.rest.slice(3) || null };
}

const byNumber =
  (event: string, icon: NotificationIconName, action = false) =>
  (body: string): PartsFound | null => {
    const n = numbered(body);
    return n && { subject: n.subject, event: n.task ? `${event}: ${n.task}` : event, reference: ref(n.id), icon, action };
  };

/** Closed requests and tickets repeat the state at the end: «Subject (resuelta)». */
const closed = (event: string, icon: NotificationIconName) => (body: string) => {
  const n = numbered(body.replace(/ \((?:resuelt|cancelad)[ao]\)$/, ''));
  return n && { subject: n.subject, event, reference: ref(n.id), icon };
};

/** Titles with the document: «Le toca corregir: contract.docx». The body adds the number and maybe a comment. */
const document =
  (event: string, icon: NotificationIconName, options: { action?: boolean; comment?: boolean } = {}) =>
  (body: string, title: RegExpMatchArray): PartsFound => {
    const m = requestBody(body);
    return {
      subject: title[title.length - 1],
      event,
      detail: options.comment ? (m?.rest ?? null) : null,
      reference: ref(m?.id),
      icon,
      action: options.action,
    };
  };

/** Signature notices without the name of the document: the subject of the request is the second part. */
const unnamedDocument = (event: string, icon: NotificationIconName) => (body: string): PartsFound | null => {
  const m = requestBody(body);
  if (!m) return null;
  const first = m.rest?.split(' · ')[0];
  const isName = first && !/^(Autorice |Abra |Recibirá |Este documento |Ya firmó |Paso \d|Versión )/.test(first);
  return { subject: isName ? first : requestName(m.id), event, reference: isName ? ref(m.id) : null, icon, action: true };
};

/** `Solicitud #12 · file.pdf — Subject. Closing sentence.` */
const signatureProgress = (event: string, icon: NotificationIconName, ending: string) => (body: string): PartsFound | null => {
  const head = leading(body.endsWith(ending) ? body.slice(0, body.length - ending.length) : body, 'Solicitud ');
  if (!head) return null;
  const [file, subject] = cut(head.rest, ' — ') ?? [head.rest, ''];
  if (file && !file.startsWith(' · ')) return null;
  const name = file.slice(3) || subject;
  return { subject: name || requestName(head.id), event, reference: name ? ref(head.id) : null, icon };
};

const invoice = (event: string, action = false) => (body: string): PartsFound | null => {
  const m = body.match(/^(Factura .+?) · Valor (.+)$/);
  return m && { subject: m[1], event, detail: `Valor ${m[2]}`, icon: 'invoice', action };
};

const failedSend = (event: string) => (body: string): PartsFound | null => {
  const head = leading(body, 'La solicitud ') ?? leading(body, 'Solicitud ');
  const parts = head && cut(head.rest, ': ');
  return parts && { subject: requestName(head.id), event, detail: parts[1], icon: 'alert' };
};

const processLog = (event: string) => (body: string): PartsFound | null => {
  const m = body.match(/la (bitácora N\.º \S+) \((.+), lote (.+?)\)/);
  return m && { subject: `${sentence(m[1])} · ${m[2]}`, event, detail: `Lote ${m[3]}`, icon: 'validate', action: true };
};

const quality = (event: string, icon: NotificationIconName, action = false) => byNumber(event, icon, action);

/** Body `#12 · Task — comment`: the comment is not a subject. */
const qualityComment = (event: string, icon: NotificationIconName, action = false) => (body: string): PartsFound | null => {
  const n = numbered(body);
  return n && { subject: n.task ?? requestName(n.id), event, detail: n.subject, reference: n.task ? ref(n.id) : null, icon, action };
};

const RULES: Rule[] = [
  // Requests and activities
  [/^Solicitud creada$/, (b) => byNumber('Solicitud creada', 'request')(b.replace(/ fue registrada correctamente\.$/, ''))],
  [/^Nueva solicitud$/, byNumber('Solicitud nueva', 'request', true)],
  [/^Actividad asignada$/, byNumber('Actividad asignada', 'activity', true)],
  [/^Actividad resuelta$/, byNumber('Actividad resuelta', 'done')],
  [/^Solicitud resuelta$/, closed('Solicitud resuelta', 'done')],
  [/^Solicitud cancelada$/, closed('Solicitud cancelada', 'cancelled')],
  [
    /^Recordatorio$/,
    (b) => {
      const n = numbered(b);
      const who = b.match(/^(.+?) le recuerda: /)?.[1];
      return n && { subject: n.subject, event: who ? `${who} le recuerda` : 'Recordatorio', detail: n.task, reference: ref(n.id), icon: 'activity', action: true };
    },
  ],
  [
    /^Acciones (?:vencidas|por vencer)$/,
    (b) => {
      const at = b.search(/: \d+ (?:vencida\(s\)|por vencer): /);
      if (at < 0) return null;
      const [code, subject] = cut(b.slice(0, at), ' — ') ?? [b.slice(0, at), null];
      const list = b.slice(at + 2);
      const overdue = Number(list.match(/(\d+) vencida\(s\): /)?.[1] ?? 0);
      const soon = Number(list.match(/(\d+) por vencer: /)?.[1] ?? 0);
      const events: string[] = [];
      if (overdue) events.push(overdue === 1 ? '1 acción vencida' : `${overdue} acciones vencidas`);
      if (soon) events.push(overdue ? `${soon} por vencer` : soon === 1 ? '1 acción por vencer' : `${soon} acciones por vencer`);
      return {
        subject: subject ?? code,
        event: events.join(' y '),
        detail: list.replace(' · ', '; ').replace(/\d+ (?:vencida\(s\)|por vencer): /g, ''),
        reference: subject ? code : null,
        icon: 'due',
        action: true,
      };
    },
  ],
  // Support tickets
  [/^Nuevo ticket$/, byNumber('Caso nuevo', 'ticket', true)],
  [/^Ticket reasignado$/, byNumber('Caso reasignado a usted', 'ticket', true)],
  [/^Ticket resuelto$/, closed('Caso resuelto', 'done')],
  [/^Ticket cancelado$/, closed('Caso cancelado', 'cancelled')],
  // Signature
  [/^Le toca firmar: (.+)$/, document('Le toca firmar', 'sign', { action: true })],
  [/^Firmar: (.+)$/, document('Le toca firmar', 'sign', { action: true })],
  [/^Firmar \((\d+) firmas\): (.+)$/, (b, t) => document(`Le toca firmar ${t[1]} veces`, 'sign', { action: true })(b, t)],
  [/^Le falta firmar: (.+) \(firma (\d+) de (\d+)\)$/, (b, t) => ({ ...document(`Le falta la firma ${t[2]} de ${t[3]}`, 'sign', { action: true })(b, t), subject: t[1] })],
  [/^Le falta una firma \((\d+) de (\d+)\)$/, (b, t) => unnamedDocument(`Le falta la firma ${t[1]} de ${t[2]}`, 'sign')(b)],
  [/^(?:Le toca firmar|Autorizar firma)$/, unnamedDocument('Le toca firmar', 'sign')],
  [/^Incluido como firmante · (.+)$/, document('Lo incluyeron como firmante', 'sign')],
  [/^Incluido como firmante$/, (b) => { const p = unnamedDocument('Lo incluyeron como firmante', 'sign')(b); return p && { ...p, action: false }; }],
  [/^Documento enviado a firma$/, signatureProgress('Enviado a firma', 'sign', '. El flujo de firma comenzó.')],
  [/^Documento firmado por completo$/, signatureProgress('Firmado por todos', 'done', '. Todos los firmantes completaron la firma.')],
  [/^Documento rechazado$/, signatureProgress('Un firmante lo rechazó', 'cancelled', '. Un firmante rechazó el documento.')],
  [/^Documento devuelto$/, signatureProgress('Devuelto para corregir', 'correct', '. Devuelto para corrección.')],
  [/^Firma digital$/, signatureProgress('Firma digital', 'sign', '')],
  [
    /^(?:Firma avanzada|Siguiente firmante)$/,
    (b) => {
      const head = leading(b.replace(/\.$/, ''), 'Solicitud ');
      const at = head ? head.rest.lastIndexOf(': ') : -1;
      if (!head || at < 0) return null;
      const file = head.rest.slice(3, at);
      return { subject: file || requestName(head.id), event: sentence(head.rest.slice(at + 2)), reference: file ? ref(head.id) : null, icon: 'sign' };
    },
  ],
  // Validation and drafts
  [/^(?:Validar|Documento para validar): (.+)$/, document('Le toca validar', 'validate', { action: true })],
  [/^Validar documento$/, unnamedDocument('Le toca validar', 'validate')],
  [/^Nueva versión para validar: (.+)$/, document('Nueva versión para validar', 'validate', { action: true })],
  [/^Validado internamente: (.+)$/, document('Validado, listo para el cliente', 'validate', { action: true })],
  [/^Devuelto para corrección: (.+)$/, document('Devuelto para corregir', 'correct', { action: true, comment: true })],
  [/^Aprobado para firma: (.+)$/, document('Aprobado para firma', 'validate', { action: true })],
  [/^Le toca corregir: (.+)$/, document('Le toca corregir', 'correct', { action: true, comment: true })],
  [/^Corrección pedida: (.+)$/, document('Pidieron una corrección', 'correct', { comment: true })],
  [/^El cliente rechazó el borrador: (.+)$/, document('El cliente rechazó el borrador', 'cancelled', { action: true, comment: true })],
  [/^Aprobado por el cliente: (.+)$/, document('Aprobado por el cliente', 'done', { action: true })],
  [/^Enviar enlace al siguiente aprobador: (.+)$/, document('Envíe el enlace al siguiente aprobador', 'validate', { action: true, comment: true })],
  [/^(.+ le hizo una [^:]+): (.+)$/, (b, t) => document(t[1], 'validate', { comment: true })(b, t)],
  [/^(.+ (?:respondió|reabrió) la marca \d+): (.+)$/, (b, t) => document(t[1], 'validate', { comment: true })(b, t)],
  [/^(.+?) validó (.+)$/, (b, t) => document(`${t[1]} lo validó`, 'validate', { comment: true })(b, t)],
  // Invoices, purchases and SAPSEND
  [/^Autorización de factura pendiente$/, invoice('Le toca autorizar', true)],
  [/^Factura autorizada$/, invoice('Factura autorizada')],
  [/^Factura no autorizada$/, invoice('Factura no autorizada')],
  [
    /^Solicitud de compra para cotizar$/,
    (b) => {
      const head = leading(b, 'El borrador ');
      const parts = head && cut(head.rest, ' paso a cotizacion.');
      return parts && { subject: `Solicitud de compra #${head.id}`, event: 'Le toca cotizar', detail: parts[1].trim() || null, icon: 'purchase', action: true };
    },
  ],
  [/^(Error de envío a SAPSEND|Error de autorización en SAPSEND|Archivos no enviados a SAPSEND)$/, (b, t) => failedSend(t[1])(b)],
  // Projects
  [/^(.+?) lo mencionó · (.+)$/, (b, t) => ({ subject: t[2], event: `${t[1]} lo mencionó`, detail: b || null, icon: 'mention' })],
  // Quality documents
  [/^Tarea documental asignada$/, quality('Tarea asignada', 'document', true)],
  [/^Autorización pendiente en Documentos$/, quality('Le toca autorizar', 'document', true)],
  [/^Documento devuelto a elaboración$/, qualityComment('Devuelto a elaboración', 'correct', true)],
  [/^Solicitud documental cancelada$/, quality('Solicitud documental cancelada', 'cancelled')],
  [/^Nueva nota en solicitud documental$/, qualityComment('Nota nueva', 'document')],
  [/^Solicitud documental avanzó$/, quality('Avanzó', 'document')],
  [/^Lectura obligatoria de documento$/, (b) => { const n = numbered(b); return n && { subject: n.subject, event: 'Le toca leer y firmar', reference: ref(n.id), icon: 'reading', action: true }; }],
  [/^Recordatorio: lectura obligatoria pendiente$/, (b) => { const n = numbered(b); return n && { subject: n.subject, event: 'Tiene pendiente leer y firmar', reference: ref(n.id), icon: 'reading', action: true }; }],
  [/^Avance de lectura de un documento$/, (b) => { const n = numbered(b); return n && { subject: n.subject, event: 'Avance de lectura', detail: n.task, reference: ref(n.id), icon: 'reading' }; }],
  [
    /^Una persona no entendió un documento$/,
    (b) => {
      const m = b.match(/^#(\d+) · .+? no entendió «(.+?)»: (.+)$/);
      return m && { subject: m[2], event: 'Una persona no lo entendió', detail: m[3], reference: ref(m[1]), icon: 'reading', action: true };
    },
  ],
  [
    /^Revisión menor de Calidad en un documento$/,
    (b) => {
      const m = b.match(/^#(\d+) · Calidad hizo una revisión menor: (.+)$/);
      return m && { subject: requestName(m[1]), event: 'Calidad hizo una revisión menor', detail: m[2], icon: 'document' };
    },
  ],
  [
    /^Documento vigente$/,
    (b) => {
      const m = b.match(/^(.+?) está vigente desde (\S+) — (.+)$/);
      return m && { subject: m[3], event: `Vigente desde ${m[2]}`, reference: m[1], icon: 'document' };
    },
  ],
  [
    /^Creación de documento no autorizada$/,
    (b) => {
      const m = b.match(/^#(\d+) · (.+) — (.+?)$/);
      return m && { subject: m[2], event: 'Calidad no autorizó crearlo', detail: m[3], reference: ref(m[1]), icon: 'cancelled' };
    },
  ],
  [
    /^Solicitud de copia no controlada$/,
    (b) => {
      const m = b.match(/^(.+?) pide una copia no controlada de (\S+) (\(.+\))\.$/);
      return m && { subject: `Copia no controlada de ${m[2]}`, event: 'Le toca decidir', detail: `${m[1]} ${m[3]}`, icon: 'document', action: true };
    },
  ],
  [
    /^Su copia no controlada fue decidida$/,
    (b) => {
      const m = b.match(/^Su copia no controlada de (.+?) fue (AUTORIZADA|\S+)(.*)$/);
      return m && { subject: `Copia no controlada de ${m[1]}`, event: sentence(m[2].toLowerCase().replace(/[.:,]$/, '')), detail: clean(m[3]).replace(/^[:.·,\s]+/, '') || null, icon: 'document' };
    },
  ],
  [
    /^Plantilla del generador por aprobar$/,
    (b) => {
      const m = b.match(/^(.+?) propone la plantilla «(.+?)» (.+?)\.?$/);
      return m && { subject: m[2], event: 'Plantilla por aprobar', detail: m[3], icon: 'document', action: true };
    },
  ],
  [
    /^Su plantilla del generador fue decidida$/,
    (b) => {
      const m = b.match(/^La plantilla «(.+?)» (\S+) fue ([^\s.:]+)(.*)$/);
      return m && { subject: m[1], event: `Plantilla ${m[3].toLowerCase()}`, detail: m[4].replace(/^[:.,\s]+/, '') || null, reference: m[2], icon: 'document' };
    },
  ],
  // Process log
  [/^Fue designado inspector de una bitácora$/, processLog('Lo designaron inspector')],
  [/^Fue designado jefe de producción de una bitácora$/, processLog('Lo designaron jefe de producción')],
  [/^Bitácora pendiente de su visto bueno$/, processLog('Le toca dar el visto bueno')],
  // Administration
  [
    /^Cuenta bloqueada por intentos fallidos$/,
    (b) => {
      const m = b.match(/^(.+?): (.+)$/);
      return m && { subject: m[1], event: 'Cuenta bloqueada', detail: m[2], icon: 'alert' };
    },
  ],
  [/^(Alerta crítica|Alerta temprana): (.+)$/, (b, t) => ({ subject: t[2], event: t[1], detail: b || null, icon: 'alert' })],
  [
    /^.*(Tarea de .+ requiere atención)$/,
    (b, t) => {
      const m = b.match(/^Solicitud #(\d+), (.+?): (.+)$/);
      return m && { subject: m[2], event: t[1], detail: sentence(m[3]), reference: ref(m[1]), icon: 'alert', action: true };
    },
  ],
];

export function notificationParts(notification: { title?: string | null; body?: string | null }): NotificationParts {
  const title = withoutSender(clean(notification.title));
  const body = clean(notification.body);
  for (const [pattern, read] of RULES) {
    const match = title.match(pattern);
    const parts = match && read(body, match);
    if (parts) return { detail: null, reference: null, icon: 'general', ...parts, action: Boolean(parts.action) };
    if (match) break;
  }
  return { subject: title || body || brandName(), event: null, detail: title ? body || null : null, reference: null, icon: 'general', action: false };
}
