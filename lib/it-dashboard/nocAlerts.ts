import { createSgcMailer, type SgcMailer } from '../sgc/email';
import { nocKindLabel } from './noc';
import { brandText } from '../brand/config';

/**
 * Down / restored alerts of the NOC (2026-12-01, Cristian Baldion).
 *
 * 1. E-mail to the TECNOLOGIA group (TECNOLOGIA339@gsslatam.com) with the
 *    existing SynerLink mailer.
 * 2. Message in the Teams channel of the group when IT_NOC_TEAMS_WEBHOOK_URL
 *    is set (Teams «Workflows» webhook: «Post to a channel when a webhook
 *    request is received», created by the channel owner). Without it, only
 *    the e-mail is sent.
 *
 * Sent only when the status changes (up → down and down → up), never every 5 minutes.
 */

export const NOC_ALERT_EMAIL_DEFAULT = 'TECNOLOGIA339@gsslatam.com';

export interface NocAlert {
  event: 'down' | 'restored';
  company: string;
  name: string;
  kind: string;
  target: string;
  detail: string;
  caseId: number | null;
  at: Date;
}

function recipients(env: Record<string, string | undefined>): string[] {
  return (env.IT_NOC_ALERT_EMAILS ?? NOC_ALERT_EMAIL_DEFAULT)
    .split(/[,;\s]+/)
    .map((v) => v.trim())
    .filter((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v));
}

export function alertTitle(a: NocAlert): string {
  return a.event === 'down' ? `🔴 Servicio CAÍDO: ${a.name} (${a.company})` : `🟢 Servicio restablecido: ${a.name} (${a.company})`;
}

export function alertRows(a: NocAlert): Array<{ label: string; value: string }> {
  const when = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' }).format(a.at);
  return [
    { label: 'Empresa', value: a.company },
    { label: 'Servicio', value: a.name },
    { label: 'Tipo', value: nocKindLabel(a.kind) },
    { label: 'Dirección', value: a.target },
    { label: 'Estado', value: a.event === 'down' ? `Caído · ${a.detail}` : `Restablecido · ${a.detail}` },
    { label: a.event === 'down' ? 'Detectado' : 'Restablecido', value: when },
    ...(a.caseId ? [{ label: 'Caso de soporte', value: `#${a.caseId}` }] : []),
  ];
}

async function postTeams(url: string, a: NocAlert): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'message',
        attachments: [
          {
            contentType: 'application/vnd.microsoft.card.adaptive',
            content: {
              type: 'AdaptiveCard',
              version: '1.4',
              body: [
                { type: 'TextBlock', text: alertTitle(a), weight: 'Bolder', size: 'Medium', wrap: true, color: a.event === 'down' ? 'Attention' : 'Good' },
                { type: 'FactSet', facts: alertRows(a).map((r) => ({ title: r.label, value: r.value })) },
              ],
            },
          },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Teams respondió ${res.status}`);
  } finally {
    clearTimeout(timer);
  }
}

export async function sendNocAlerts(
  alerts: NocAlert[],
  env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
  mailer: SgcMailer = createSgcMailer()
): Promise<{ emails: number; teams: number }> {
  if (!alerts.length || env.IT_NOC_ALERTS_ENABLED === 'false') return { emails: 0, teams: 0 };
  const to = recipients(env);
  let emails = 0;
  let teams = 0;
  if (to.length) {
    try {
      const results = await mailer(
        alerts.flatMap((a) =>
          to.map((address) => ({
            to: address,
            title: alertTitle(a),
            rows: alertRows(a),
            outro: brandText('Alerta automática del monitoreo de servicios del Dashboard TI de SynerLink.'),
          }))
        )
      );
      emails = results.filter((r) => r.ok).length;
    } catch (err) {
      console.error('[it-dashboard/noc] alert e-mail failed:', err);
    }
  }
  const url = env.IT_NOC_TEAMS_WEBHOOK_URL?.trim();
  if (url && /^https:\/\//i.test(url)) {
    for (const a of alerts) {
      try {
        await postTeams(url, a);
        teams++;
      } catch (err) {
        console.warn('[it-dashboard/noc] Teams:', err instanceof Error ? err.message : err);
      }
    }
  }
  return { emails, teams };
}
