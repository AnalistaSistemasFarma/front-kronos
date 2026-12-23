import type { AccesoCorreo } from '../correo/db';
import type { SentMailRef } from '../correo/types';
import { caseStatusOf, isEmailAddress, renderTemplate, MAX_SUBJECT_CHARS } from './cases';
import type { NewEvent } from './casesDb';
import { VIGILANCE_PROGRAMS, type VigilanceProgram } from './constants';
import { normalizeLabel, reporterContact, summarize, type FormValue } from './fields';

/**
 * FIRST CONTACT of a vigilance case (pharmacovigilance and technovigilance, 2026-12-21).
 * When the public form creates the request, the conversation with the reporter starts:
 *   1. «Reporte recibido»: the reporter's submission is the first interaction of the history
 *      (who reported, product, outcome and initial classification; visible for the reporter).
 *   2. Acknowledgement e-mail sent FROM THE PROGRAM'S SHARED MAILBOX of the company (mailbox.ts) or, when
 *      there is none, from the mailbox of the company contact (Correo module), with its thread linked to
 *      the request, so the reporter's replies reach the same history. It ends with the link of the
 *      company's personal-data policy (privacyPolicy.ts).
 * If the acknowledgement cannot be sent (no reporter e-mail, no company contact, Correo off or without
 * access), an internal note says why, so the team writes to the reporter by hand.
 * Pure orchestration: every side effect is injected (unit tested).
 */

export type CaseContextRow = {
  companyId: number;
  company: string;
  consecutive: string | null;
  receivedAt: string;
};

export type FirstContactTemplate = { id: number; subject: string; body: string };

export type FirstContactDeps = {
  mode: 'off' | 'mock' | 'graph';
  loadContext: (requestId: number) => Promise<CaseContextRow | null>;
  contactOf: (companyId: number) => Promise<{ userId: string; name: string; email: string | null } | null>;
  ackTemplate: (companyId: number, program: VigilanceProgram) => Promise<FirstContactTemplate | null>;
  /** Access on the program's shared mailbox of the company (acting as the contact), or null when none is configured or SynerLink cannot send from it. */
  sharedMailbox: (companyId: number, program: VigilanceProgram, contact: { userId: string; name: string }) => Promise<AccesoCorreo | null>;
  mailAccess: (email: string) => Promise<AccesoCorreo | null>;
  /** Absolute link of the company's personal-data policy, added at the end of the acknowledgement. */
  privacyPolicyUrl: (company: string) => string | null;
  send: (access: AccesoCorreo, mail: { to: string; subject: string; text: string }) => Promise<SentMailRef | null>;
  link: (access: AccesoCorreo, sent: SentMailRef, requestId: number, subject: string) => Promise<void>;
  record: (event: NewEvent) => Promise<unknown>;
};

export type FirstContactResult = { acknowledged: boolean; reason: string | null };

/** Label patterns of the answers shown in the first interaction. */
const OUTCOME_LABEL = /^(desenlace del paciente|desenlace final|es un evento serio)/;
const CLASSIFICATION_LABEL = /^clasificacion inicial/;

function answer(values: FormValue[], pattern: RegExp): string | null {
  const v = values.find((x) => pattern.test(normalizeLabel(x.label)) && x.value);
  return v?.value?.trim() || null;
}

/** Text of the first interaction (the reporter's submission). No clinical narrative: only what routes the case. */
export function receivedMessage(program: VigilanceProgram, values: FormValue[]): string {
  const reporter = reporterContact(values);
  const s = summarize(values);
  const lines = [`El reportante envió el ${VIGILANCE_PROGRAMS[program].reportNoun.toLowerCase()} por el formulario web.`];
  if (reporter.name || reporter.email) lines.push(`Reportante: ${[reporter.name, reporter.email].filter(Boolean).join(' · ')}`);
  if (s.drug) lines.push(`${program === 'technovigilance' ? 'Dispositivo' : 'Medicamento'}: ${s.drug}`);
  const classification = answer(values, CLASSIFICATION_LABEL);
  if (classification) lines.push(`Clasificación inicial del reportante: ${classification}`);
  const outcome = answer(values, OUTCOME_LABEL);
  if (outcome) lines.push(`Desenlace indicado: ${outcome}`);
  return lines.join('\n');
}

/** Acknowledgement used when the company has no «Acuse de recibo» template. */
export function defaultAck(program: VigilanceProgram): FirstContactTemplate {
  const label = VIGILANCE_PROGRAMS[program].label.toLowerCase();
  return {
    id: 0,
    subject: `Hemos recibido su reporte de ${label} {{radicado}}`,
    body: `Estimado(a) {{reportante}}:

Hemos recibido su reporte de ${label} con el radicado **{{radicado}}** el {{fecha_recepcion}}.

Nuestro equipo lo revisará y le escribirá por este mismo correo. Si tiene más información o soportes, puede responder a este mensaje.

Cordialmente,
{{responsable}}
${VIGILANCE_PROGRAMS[program].label} · {{empresa}}`,
  };
}

export function templateValues(
  ctx: CaseContextRow,
  requestId: number,
  values: FormValue[],
  responsible: string
): Record<string, string> {
  const s = summarize(values);
  return {
    radicado: ctx.consecutive || `#${requestId}`,
    reportante: reporterContact(values).name ?? '',
    empresa: ctx.company,
    medicamento: s.drug ?? '',
    'fecha_recepcion': new Date(ctx.receivedAt).toLocaleDateString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: 'long', year: 'numeric' }),
    estado: caseStatusOf('received').label,
    responsable: responsible,
  };
}

/** Adds the personal-data policy link at the end of the acknowledgement (once, if the template lacks it). */
export function withPolicyLink(text: string, policyUrl: string | null): string {
  if (!policyUrl || text.includes(policyUrl)) return text;
  return `${text}\n\nPuede consultar nuestra política de tratamiento de datos personales aquí: ${policyUrl}`;
}

export async function startFirstContact(
  input: { requestId: number; program: VigilanceProgram; values: FormValue[] },
  deps: FirstContactDeps
): Promise<FirstContactResult> {
  const { requestId, program, values } = input;
  const reporter = reporterContact(values);

  // 1. The reporter's submission: first interaction of the history.
  await deps.record({
    requestId,
    type: 'received',
    statusKey: 'received',
    visibility: 'reporter',
    channel: 'web',
    message: receivedMessage(program, values),
    userName: reporter.name || reporter.email || 'Reportante',
  });

  const skip = async (reason: string): Promise<FirstContactResult> => {
    await deps.record({
      requestId,
      type: 'note',
      visibility: 'internal',
      channel: 'internal',
      message: `No se envió el acuse automático al reportante: ${reason} Escríbale desde «Enviar correo».`,
      userName: 'Sistema',
    });
    return { acknowledged: false, reason };
  };

  // 2. Acknowledgement e-mail from the company contact's mailbox, thread linked to the request.
  if (!reporter.email || !isEmailAddress(reporter.email)) return skip('el reporte no tiene un correo válido del reportante.');
  if (deps.mode === 'off') return skip('el módulo Correo no está habilitado en este ambiente.');
  const ctx = await deps.loadContext(requestId);
  if (!ctx) return skip('no se encontró la solicitud.');
  const contact = await deps.contactOf(ctx.companyId);
  if (!contact) return skip('la empresa no tiene responsable de farmacovigilancia configurado.');
  // The program's shared mailbox first (the whole team answers there); otherwise the contact's own mailbox.
  // `sharedMailbox` only returns it when SynerLink may send from it (mailbox.ts, canSendFromMailbox).
  const shared = await deps.sharedMailbox(ctx.companyId, program, contact);
  const personalAccess = () => (contact.email ? deps.mailAccess(contact.email) : Promise.resolve(null));
  let access = shared;
  if (!access) {
    if (!contact.email) return skip('la empresa no tiene responsable de farmacovigilancia configurado.');
    access = await personalAccess();
    if (!access) return skip(`${contact.name} no tiene el módulo Correo y no hay buzón compartido de ${VIGILANCE_PROGRAMS[program].label.toLowerCase()} configurado.`);
  }

  const template = (await deps.ackTemplate(ctx.companyId, program)) ?? defaultAck(program);
  const vars = templateValues(ctx, requestId, values, contact.name);
  const subject = renderTemplate(template.subject, vars).slice(0, MAX_SUBJECT_CHARS);
  const text = withPolicyLink(renderTemplate(template.body, vars), deps.privacyPolicyUrl(ctx.company));
  const mail = { to: reporter.email, subject, text };
  const errorText = (err: unknown) => (err instanceof Error ? err.message : 'error');

  let sent: SentMailRef | null;
  try {
    sent = await deps.send(access, mail);
  } catch (err) {
    // A failing shared mailbox (for example, the Graph app still without Mail.Send on it) must not leave
    // the reporter without acknowledgement: retry once from the contact's own mailbox.
    const fallback = shared ? await personalAccess() : null;
    if (!fallback) return skip(`el envío falló (${errorText(err)}).`);
    try {
      sent = await deps.send(fallback, mail);
    } catch (retryErr) {
      return skip(`el envío falló desde el buzón compartido ${shared?.email} (${errorText(err)}) y desde el correo de ${contact.name} (${errorText(retryErr)}).`);
    }
    access = fallback;
    await deps.record({
      requestId,
      type: 'note',
      visibility: 'internal',
      channel: 'internal',
      message: `El acuse no se pudo enviar desde el buzón compartido ${shared?.email} (${errorText(err)}); salió desde el correo de ${contact.name}. Revise con TI el permiso de envío del buzón.`,
      userName: 'Sistema',
    });
  }
  if (sent) {
    try {
      await deps.link(access, sent, requestId, subject);
    } catch (err) {
      console.error('Vigilance acknowledgement sent but its thread could not be linked:', err);
    }
  }
  await deps.record({
    requestId,
    type: 'email_out',
    statusKey: null,
    visibility: 'reporter',
    channel: 'email',
    message: text,
    emailTo: reporter.email,
    emailSubject: subject,
    templateId: template.id || null,
    userId: contact.userId,
    userName: contact.name,
  });
  return { acknowledged: true, reason: null };
}

/** Picks the acknowledgement template of the program (name starts with «Acuse de recibo»). */
export function pickAckTemplate<T extends { name: string; program?: string | null }>(templates: T[], program: VigilanceProgram): T | null {
  const acks = templates.filter((t) => normalizeLabel(t.name).startsWith('acuse de recibo'));
  return acks.find((t) => t.program === program) ?? acks.find((t) => !t.program) ?? null;
}
