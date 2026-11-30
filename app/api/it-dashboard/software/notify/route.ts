import { NextResponse } from 'next/server';
import { MAX_NOTIFY_EMAILS, isEmail, parseEmailList } from '../../../../../lib/it-dashboard/software';
import { sendManualExpiryNotice } from '../../../../../lib/it-dashboard/softwareExpiryJob';
import { NO_STORE, itDashboardUser, positiveId } from '../../_guard';

export const dynamic = 'force-dynamic';

const MAX_ITEMS = 50;

/**
 * POST /api/it-dashboard/software/notify { ids: number[], recipients: string[] | "a@x.com, b@y.com" }
 * Sends the renewal notice of the selected records to the given e-mails (calendar «Notificar»).
 */
export async function POST(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const body = (await req.json().catch(() => null)) as { ids?: unknown; recipients?: unknown } | null;

    const ids = Array.isArray(body?.ids)
      ? Array.from(new Set(body!.ids.map((v) => positiveId(String(v))).filter((v): v is number => v != null)))
      : [];
    if (!ids.length || ids.length > MAX_ITEMS) {
      return NextResponse.json({ error: 'Elija los registros a notificar.' }, { status: 400 });
    }
    const recipients = parseEmailList(body?.recipients);
    const bad = recipients.find((e) => !isEmail(e));
    if (!recipients.length) return NextResponse.json({ error: 'Escriba al menos un correo.' }, { status: 400 });
    if (bad) return NextResponse.json({ error: `Correo no válido: ${bad}` }, { status: 400 });
    if (recipients.length > MAX_NOTIFY_EMAILS) {
      return NextResponse.json({ error: `Máximo ${MAX_NOTIFY_EMAILS} destinatarios.` }, { status: 400 });
    }

    const r = await sendManualExpiryNotice(ids, recipients, user);
    if (!r.items) return NextResponse.json({ error: 'No se encontraron los registros.' }, { status: 404 });
    if (!r.sent) {
      return NextResponse.json({ error: 'El servicio de correo no pudo enviar el aviso. Intente más tarde.' }, { status: 502 });
    }
    return NextResponse.json(r, { headers: NO_STORE });
  } catch (err) {
    console.error('Error POST /api/it-dashboard/software/notify:', err);
    return NextResponse.json({ error: 'No se pudo enviar el aviso.' }, { status: 500 });
  }
}
