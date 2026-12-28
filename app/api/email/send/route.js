import { getServerSession } from 'next-auth';
import { authOptions } from '../../auth/[...nextauth]/route';
import {
  buildEmailTargetUrl,
  postToEmailService,
  DEFAULT_EMAIL_LOGO,
} from '../../../../lib/email/sendServerMessage';
import { brandText } from '../../../../lib/brand/config';

/**
 * Proxy server-side para el servicio de correo (API_EMAIL).
 * El cliente llama a /api/email/send (mismo origen); el servidor reenvía a sapsend.
 */

export async function POST(req) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
    }

    const apiEmail = process.env.API_EMAIL;
    if (!apiEmail) {
      console.error('[email/send] API_EMAIL no está configurada');
      return new Response(
        JSON.stringify({ error: 'Servicio de correo no configurado' }),
        { status: 500 }
      );
    }

    const { userEmail, title, table, outro, logoUrl, from, fromEmail, sender } =
      await req.json();

    if (!userEmail || !String(userEmail).trim()) {
      return new Response(
        JSON.stringify({ error: 'Destinatario (userEmail) requerido' }),
        { status: 400 }
      );
    }

    const targetUrl = buildEmailTargetUrl(apiEmail);
    const resolvedFromRaw = String(
      fromEmail || from || sender || process.env.ORION_INVITE_FROM || 'notificador@gsslatam.com'
    ).trim();
    const emailOnly =
      /<([^>]+)>/.exec(resolvedFromRaw)?.[1]?.trim() || resolvedFromRaw;
    const payload = {
      userEmail,
      title,
      table,
      outro,
      logoUrl: logoUrl || DEFAULT_EMAIL_LOGO,
      from: emailOnly.includes('<') ? emailOnly : `${brandText('GSS LATAM')} <${emailOnly}>`,
      fromEmail: emailOnly,
      sender: emailOnly,
      mailFrom: emailOnly,
    };

    const { status, body } = await postToEmailService(targetUrl, payload);

    if (status < 200 || status >= 300) {
      console.error(`[email/send] ${targetUrl} respondió ${status}: ${body}`);
      return new Response(
        JSON.stringify({ error: 'El servicio de correo rechazó el envío', status, details: body }),
        { status: 502 }
      );
    }

    let parsed = null;
    try {
      parsed = body ? JSON.parse(body) : null;
    } catch {
      parsed = { raw: body };
    }

    return new Response(JSON.stringify({ success: true, result: parsed }), { status: 200 });
  } catch (err) {
    console.error('[email/send] Error reenviando al servicio de correo:', err);
    return new Response(
      JSON.stringify({ error: 'Error al enviar el correo', details: err?.message }),
      { status: 500 }
    );
  }
}
