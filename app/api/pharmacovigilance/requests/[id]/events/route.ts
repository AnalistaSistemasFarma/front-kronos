import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../../../auth/[...nextauth]/route';
import { withMssqlPool } from '../../../../../../lib/mssqlPool';
import { caseAccess } from '../../../../../../lib/pharmacovigilance/caseDetail';
import {
  MAX_SUBJECT_CHARS,
  cleanMessage,
  isCaseStatusKey,
  isClassificationKey,
  isEmailAddress,
} from '../../../../../../lib/pharmacovigilance/cases';
import { CasesUnavailableError, recordEvent, type NewEvent } from '../../../../../../lib/pharmacovigilance/casesDb';

export const dynamic = 'force-dynamic';

type Body = {
  action?: unknown;
  statusKey?: unknown;
  classification?: unknown;
  message?: unknown;
  visibility?: unknown;
  emailFrom?: unknown;
  emailSubject?: unknown;
};

/**
 * POST: one action on the case, stored in the interactions history.
 *   { action: 'status', statusKey, message?, visibility }      change of status
 *   { action: 'note', message, visibility? }                   note (internal by default)
 *   { action: 'classification', classification, message? }     serious / non serious (internal)
 *   { action: 'email_in', message, emailFrom?, emailSubject? } reply received by e-mail, typed or pasted
 * Needs the module subprocess and the «Gestionar» marker of the case program for the request company.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email ? String(session.user.email) : null;
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const user = session?.user as { id?: string; name?: string | null } | undefined;

  const { id } = await params;
  const requestId = Number.parseInt(id, 10);
  if (!Number.isInteger(requestId) || requestId <= 0) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });

  const body = (await req.json().catch(() => null)) as Body | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Cuerpo inválido' }, { status: 400 });

  const message = cleanMessage(body.message);
  const visibility = body.visibility === 'reporter' ? 'reporter' : 'internal';
  const base = { requestId, userId: user?.id ? String(user.id) : null, userName: user?.name ?? email };
  let event: NewEvent;

  switch (body.action) {
    case 'status':
      if (!isCaseStatusKey(body.statusKey)) return NextResponse.json({ error: 'Estado no válido' }, { status: 400 });
      event = { ...base, type: 'status', statusKey: body.statusKey, visibility, channel: 'internal', message: message || null };
      break;
    case 'note':
      if (!message) return NextResponse.json({ error: 'Escriba la nota.' }, { status: 400 });
      event = { ...base, type: 'note', visibility, channel: 'internal', message };
      break;
    case 'classification':
      if (!isClassificationKey(body.classification)) return NextResponse.json({ error: 'Clasificación no válida' }, { status: 400 });
      event = { ...base, type: 'classification', classification: body.classification, visibility: 'internal', channel: 'internal', message: message || null };
      break;
    case 'email_in': {
      if (!message) return NextResponse.json({ error: 'Pegue el texto del correo recibido.' }, { status: 400 });
      const from = typeof body.emailFrom === 'string' ? body.emailFrom.trim() : '';
      if (from && !isEmailAddress(from)) return NextResponse.json({ error: 'El remitente no es un correo válido.' }, { status: 400 });
      event = {
        ...base,
        type: 'email_in',
        visibility: 'reporter',
        channel: 'email',
        message,
        emailTo: from || null,
        emailSubject: cleanMessage(body.emailSubject, MAX_SUBJECT_CHARS) || null,
      };
      break;
    }
    default:
      return NextResponse.json({ error: 'Acción no válida' }, { status: 400 });
  }

  try {
    const result = await withMssqlPool(async (pool) => {
      const access = await caseAccess(pool, email, requestId, 'manage');
      if (!access.ok) return access;
      const eventId = await recordEvent(pool, event);
      return { ok: true as const, eventId };
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true, id: result.eventId }, { status: 201 });
  } catch (err) {
    if (err instanceof CasesUnavailableError) return NextResponse.json({ error: err.message }, { status: 503 });
    console.error('Error saving a pharmacovigilance case event:', err);
    return NextResponse.json({ error: 'No se pudo guardar la acción.' }, { status: 500 });
  }
}
