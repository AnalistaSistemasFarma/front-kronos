import { caseStatusOf, classificationOf, eventTitle, type CaseEvent } from './cases';

/**
 * Case dossier («Expediente») as printable HTML (A4). Pure and fully escaped: every value
 * comes from the public form or from the team, so nothing is trusted as HTML.
 * Layout follows the dossier the pharmacovigilance team uses today: header, report data
 * table and case traceability.
 */

export type DossierInput = {
  caseNumber: string;
  reportType: string;
  company: string;
  receivedAt: string;
  statusKey: string;
  classification: string;
  fields: { label: string; value: string }[];
  events: CaseEvent[];
  generatedBy: string;
  generatedAt: string;
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

/** Date and time in Colombia (dd/mm/yyyy hh:mm) from a real UTC instant. */
export function formatBogota(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`;
}

/** Request dates are stored in Colombia time without zone: this returns the real UTC instant. */
export const COLOMBIA_OFFSET_MS = 5 * 60 * 60 * 1000;
export function storedLocalToUtcIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + COLOMBIA_OFFSET_MS).toISOString();
}

function nl2br(text: string): string {
  return escapeHtml(text).replace(/\r?\n/g, '<br />');
}

function eventMeta(e: CaseEvent): string {
  const parts = [`<b>${escapeHtml(formatBogota(e.createdAt))}</b>`, escapeHtml(e.createdByName || 'Sistema')];
  if (e.type === 'status' || e.type === 'received') parts.push(`Estado: <b>${escapeHtml(caseStatusOf(e.statusKey ?? 'received').label)}</b>`);
  else parts.push(escapeHtml(eventTitle(e)));
  if (e.channel === 'email') parts.push('Vía correo');
  parts.push(e.visibility === 'reporter' ? 'Visible para el reportante' : 'Nota interna');
  return parts.join(' · ');
}

function eventBody(e: CaseEvent): string {
  const lines: string[] = [];
  if (e.type === 'email_out' || e.type === 'email_in') {
    if (e.emailSubject) lines.push(`<div class="mail"><b>Asunto:</b> ${escapeHtml(e.emailSubject)}</div>`);
    if (e.emailTo) lines.push(`<div class="mail"><b>${e.type === 'email_out' ? 'Para' : 'De'}:</b> ${escapeHtml(e.emailTo)}</div>`);
  }
  if (e.message) lines.push(`<div class="msg">${nl2br(e.message)}</div>`);
  return lines.join('');
}

export function buildDossierHtml(d: DossierInput): string {
  const status = caseStatusOf(d.statusKey);
  const classification = classificationOf(d.classification);
  const rows = d.fields
    .filter((f) => f.value !== '')
    .map((f) => `<tr><th>${escapeHtml(f.label)}</th><td>${nl2br(f.value)}</td></tr>`)
    .join('');
  const events = d.events
    .map(
      (e) => `<div class="event ${e.visibility === 'reporter' ? 'visible' : 'internal'}">
  <div class="meta">${eventMeta(e)}</div>
  ${eventBody(e)}
</div>`
    )
    .join('');

  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8" /><title>Expediente ${escapeHtml(d.caseNumber)}</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 10pt; color: #1f2933; margin: 0; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #1f2933; padding-bottom: 10pt; margin-bottom: 16pt; }
  h1 { font-size: 20pt; margin: 0 0 2pt; }
  .type { font-weight: 600; margin-bottom: 8pt; }
  .badges span { display: inline-block; font-size: 8.5pt; font-weight: 700; margin-right: 14pt; }
  .company { text-align: right; font-size: 9.5pt; }
  h2 { font-size: 9pt; letter-spacing: 1.2pt; text-transform: uppercase; margin: 18pt 0 8pt; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; vertical-align: top; padding: 6pt 8pt; border-bottom: 1px solid #e4e7eb; }
  th { width: 38%; font-weight: 600; color: #3e4c59; }
  tr { break-inside: avoid; }
  .event { border-left: 4px solid #9aa5b1; padding: 4pt 10pt; margin: 0 0 10pt; break-inside: avoid; }
  .event.visible { border-left-color: #1f6feb; }
  .meta { font-size: 8.5pt; color: #52606d; margin-bottom: 3pt; }
  .msg { font-size: 10pt; }
  .mail { font-size: 9pt; color: #3e4c59; }
  footer { border-top: 1px solid #e4e7eb; margin-top: 18pt; padding-top: 6pt; font-size: 8pt; color: #7b8794; }
</style></head>
<body>
<header>
  <div>
    <h1>Expediente ${escapeHtml(d.caseNumber)}</h1>
    <div class="type">${escapeHtml(d.reportType)}</div>
    <div class="badges"><span>${escapeHtml(classification.label)}</span><span>${escapeHtml(status.label)}</span></div>
  </div>
  <div class="company">${escapeHtml(d.company)}<br />Recibido: ${escapeHtml(formatBogota(d.receivedAt))}</div>
</header>
<h2>Datos del reporte</h2>
<table>${rows || '<tr><td>Sin datos.</td></tr>'}</table>
<h2>Trazabilidad del caso</h2>
${events || '<p>Sin eventos registrados.</p>'}
<footer>Expediente generado el ${escapeHtml(formatBogota(d.generatedAt))} por ${escapeHtml(d.generatedBy)}.</footer>
</body></html>`;
}
