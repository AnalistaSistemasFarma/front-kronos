import { NextResponse } from 'next/server';
import { withMssqlPool } from '../../../../../../lib/mssqlPool';
import { enviarNuevo, linkSentThread } from '../../../../../../lib/correo/service';
import { isCorreoError } from '../../../../../../lib/correo/errors';
import { getCorreoContext } from '../../../../correo/_lib/context';
import { caseAccess } from '../../../../../../lib/pharmacovigilance/caseDetail';
import {
  MAX_SUBJECT_CHARS,
  cleanMessage,
  isCaseStatusKey,
  isEmailAddress,
} from '../../../../../../lib/pharmacovigilance/cases';
import { CasesUnavailableError, recordEvent } from '../../../../../../lib/pharmacovigilance/casesDb';

export const dynamic = 'force-dynamic';

/**
 * POST { to, subject, message, templateId?, statusKey? }
 * Sends an e-mail to the reporter FROM THE MAILBOX OF THE PERSON IN CHARGE (module Correo,
 * Microsoft Graph, same limits and audit as «Redactar») and stores it in the interactions
 * history as «vía correo», visible for the reporter. With statusKey, the case also changes
 * status in the same history entry. Needs the module subprocess and the «Gestionar» marker of
 * the case program for the request company, and access to the Correo module.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const requestId = Number.parseInt(id, 10);
  if (!Number.isInteger(requestId) || requestId <= 0) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });

  // Session, Correo module access and the «envio» rate limit (10 per minute).
  const ctx = await getCorreoContext(req, 'envio');
  if (ctx instanceof Response) {
    if (ctx.status === 403) {
      return NextResponse.json({ error: 'Para enviar correos desde el caso necesita el módulo Correo. Pídalo a TI.' }, { status: 403 });
    }
    return ctx;
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Cuerpo inválido' }, { status: 400 });
  const to = typeof body.to === 'string' ? body.to.trim() : '';
  const subject = cleanMessage(body.subject, MAX_SUBJECT_CHARS);
  const message = cleanMessage(body.message);
  const templateId = Number.isInteger(body.templateId) ? (body.templateId as number) : null;
  const statusKey = body.statusKey == null || body.statusKey === '' ? null : body.statusKey;
  if (!isEmailAddress(to)) return NextResponse.json({ error: 'El destinatario no es un correo válido.' }, { status: 400 });
  if (!subject) return NextResponse.json({ error: 'Escriba el asunto.' }, { status: 400 });
  if (!message) return NextResponse.json({ error: 'Escriba el mensaje.' }, { status: 400 });
  if (statusKey !== null && !isCaseStatusKey(statusKey)) return NextResponse.json({ error: 'Estado no válido' }, { status: 400 });

  try {
    const access = await withMssqlPool((pool) => caseAccess(pool, ctx.acceso.email, requestId, 'manage'));
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

    // Input contract of the existing Correo module (lib/correo/service.ts).
    // trackThread: the thread is linked to the request so the reporter's replies reach the case history.
    const mail = { para: [to], cc: [], cco: [], asunto: subject, texto: message, adjuntos: [], ip: ctx.ip, trackThread: true }; // english-check-ignore: Correo module contract
    const sentResult = await enviarNuevo(ctx.deps, ctx.acceso, mail);
    const sent = sentResult?.sent ?? null;
    let replyTracking = true;
    if (sent) {
      try {
        await linkSentThread(ctx.deps, ctx.acceso, sent, requestId, subject);
      } catch (err) {
        // The e-mail already left; only the automatic reading of replies is lost.
        replyTracking = false;
        console.error('Pharmacovigilance e-mail sent but its thread could not be linked:', err);
      }
    } else {
      replyTracking = false;
    }

    try {
      await withMssqlPool((pool) =>
        recordEvent(pool, {
          requestId,
          type: 'email_out',
          statusKey,
          visibility: 'reporter',
          channel: 'email',
          message,
          emailTo: to,
          emailSubject: subject,
          templateId,
          userId: ctx.acceso.idUser,
          userName: ctx.acceso.nombre ?? ctx.acceso.email,
        })
      );
    } catch (err) {
      // The e-mail already left: say so instead of failing, so nobody sends it twice.
      const reason = err instanceof CasesUnavailableError ? err.message : 'No se pudo guardar en el historial.';
      console.error('Pharmacovigilance e-mail sent but not stored in the history:', err);
      return NextResponse.json({ ok: true, stored: false, replyTracking, warning: `El correo se envió. ${reason}` });
    }
    return NextResponse.json({ ok: true, stored: true, replyTracking }, { status: 201 });
  } catch (err) {
    if (isCorreoError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('Error sending a pharmacovigilance e-mail:', err);
    return NextResponse.json({ error: 'No se pudo enviar el correo.' }, { status: 500 });
  }
}
