import { caseStatusOf, classificationOf, eventTitle, type CaseEvent } from './cases';
import type { DossierBrand } from './dossierBrand';
import { brandName } from '../brand/config';

/**
 * Case dossier («Expediente») as printable HTML (A4). Pure and fully escaped: every value
 * comes from the public form or from the team, so nothing is trusted as HTML.
 * Institutional layout: company logo + brand colors, form sections and case traceability.
 */

export type DossierSection = { title: string; fields: { label: string; value: string }[] };

export type DossierInput = {
  caseNumber: string;
  reportType: string;
  company: string;
  receivedAt: string;
  statusKey: string;
  classification: string;
  fields: { label: string; value: string }[];
  /** When set, fields are rendered by section (preferred). */
  sections?: DossierSection[];
  events: CaseEvent[];
  generatedBy: string;
  generatedAt: string;
  brand?: DossierBrand;
  responsibleName?: string | null;
  responsibleEmail?: string | null;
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

function fieldRows(fields: { label: string; value: string }[]): string {
  return fields
    .filter((f) => f.value !== '')
    .map((f) => `<tr><th>${escapeHtml(f.label)}</th><td>${nl2br(f.value)}</td></tr>`)
    .join('');
}

function renderSections(d: DossierInput): string {
  const sections =
    d.sections && d.sections.length > 0
      ? d.sections
      : [{ title: 'Datos del reporte', fields: d.fields.filter((f) => f.value !== '') }];

  return sections
    .map((section) => {
      const rows = fieldRows(section.fields);
      if (!rows) return '';
      return `<section class="block">
  <h2>${escapeHtml(section.title)}</h2>
  <table>${rows}</table>
</section>`;
    })
    .join('');
}

export function buildDossierHtml(d: DossierInput): string {
  const status = caseStatusOf(d.statusKey);
  const classification = classificationOf(d.classification);
  const brand = d.brand;
  const primary = brand?.primary ?? '#1a3c6e';
  const secondary = brand?.secondary ?? '#2f5a98';
  const font = brand?.fontFamily ?? "Calibri, 'Segoe UI', Arial, sans-serif";
  const companyLabel = brand?.companyLabel ?? d.company;
  const logo = brand?.logoDataUrl
    ? `<img class="logo" src="${brand.logoDataUrl}" alt="${escapeHtml(companyLabel)}" />`
    : `<div class="logo-fallback">${escapeHtml(companyLabel)}</div>`;

  const events = d.events
    .map(
      (e) => `<div class="event ${e.visibility === 'reporter' ? 'visible' : 'internal'}">
  <div class="meta">${eventMeta(e)}</div>
  ${eventBody(e)}
</div>`
    )
    .join('');

  const responsible = d.responsibleName
    ? `<div class="meta-row"><span class="k">Responsable del caso</span><span class="v">${escapeHtml(d.responsibleName)}${
        d.responsibleEmail ? ` · ${escapeHtml(d.responsibleEmail)}` : ''
      }</span></div>`
    : '';

  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8" /><title>Expediente ${escapeHtml(d.caseNumber)}</title>
<style>
  @page { size: A4; margin: 14mm 12mm 16mm; }
  * { box-sizing: border-box; }
  body {
    font-family: ${font};
    font-size: 10pt;
    color: #1f2933;
    margin: 0;
    line-height: 1.45;
  }
  .banner {
    background: ${primary};
    color: #fff;
    font-size: 8pt;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    text-align: center;
    padding: 5pt 8pt;
    margin: 0 0 12pt;
    font-weight: 700;
  }
  header.masthead {
    display: flex;
    justify-content: space-between;
    align-items: stretch;
    gap: 16pt;
    border-bottom: 3px solid ${primary};
    padding-bottom: 12pt;
    margin-bottom: 12pt;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 12pt;
    min-width: 0;
    flex: 1;
  }
  .logo {
    max-height: 52pt;
    max-width: 140pt;
    object-fit: contain;
    display: block;
  }
  .logo-fallback {
    font-size: 14pt;
    font-weight: 800;
    color: ${primary};
    max-width: 160pt;
  }
  .doc-title h1 {
    font-size: 16pt;
    margin: 0 0 2pt;
    color: ${primary};
    letter-spacing: 0.02em;
  }
  .doc-title .subtitle {
    font-size: 9.5pt;
    color: #52606d;
    margin: 0 0 6pt;
  }
  .pills span {
    display: inline-block;
    font-size: 8pt;
    font-weight: 700;
    padding: 2pt 8pt;
    border-radius: 999pt;
    margin-right: 6pt;
    border: 1px solid ${primary};
    color: ${primary};
    background: #f5f8fc;
  }
  .pills .status {
    background: ${primary};
    color: #fff;
    border-color: ${primary};
  }
  .side-card {
    min-width: 150pt;
    max-width: 190pt;
    background: #f7f9fc;
    border: 1px solid #d9e2ec;
    border-left: 4px solid ${secondary};
    padding: 8pt 10pt;
    font-size: 8.5pt;
  }
  .side-card .company {
    font-weight: 800;
    font-size: 10pt;
    color: ${primary};
    margin-bottom: 4pt;
  }
  .meta-row { margin: 3pt 0; }
  .meta-row .k { display: block; color: #7b8794; font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.06em; }
  .meta-row .v { color: #1f2933; font-weight: 600; }
  h2 {
    font-size: 9pt;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    margin: 0 0 8pt;
    color: ${primary};
    border-bottom: 1px solid #d9e2ec;
    padding-bottom: 4pt;
  }
  section.block { margin: 0 0 14pt; break-inside: avoid; }
  table { width: 100%; border-collapse: collapse; }
  th, td {
    text-align: left;
    vertical-align: top;
    padding: 5pt 8pt;
    border-bottom: 1px solid #e4e7eb;
  }
  th {
    width: 36%;
    font-weight: 600;
    color: #3e4c59;
    background: #f8fafc;
  }
  tr { break-inside: avoid; }
  .event {
    border-left: 4px solid #9aa5b1;
    padding: 4pt 10pt;
    margin: 0 0 10pt;
    break-inside: avoid;
    background: #fcfdfe;
  }
  .event.visible { border-left-color: ${primary}; }
  .event.internal { border-left-color: #9aa5b1; }
  .meta { font-size: 8.5pt; color: #52606d; margin-bottom: 3pt; }
  .msg { font-size: 10pt; }
  .mail { font-size: 9pt; color: #3e4c59; }
  footer {
    border-top: 2px solid ${primary};
    margin-top: 16pt;
    padding-top: 8pt;
    font-size: 8pt;
    color: #7b8794;
    display: flex;
    justify-content: space-between;
    gap: 12pt;
  }
  footer .confidential { color: ${primary}; font-weight: 700; }
</style></head>
<body>
<div class="banner">Documento confidencial · Farmacovigilancia · Uso interno autorizado</div>
<header class="masthead">
  <div class="brand">
    ${logo}
    <div class="doc-title">
      <h1>Expediente ${escapeHtml(d.caseNumber)}</h1>
      <p class="subtitle">${escapeHtml(d.reportType)} · Reporte de evento adverso</p>
      <div class="pills">
        <span>${escapeHtml(classification.label)}</span>
        <span class="status">${escapeHtml(status.label)}</span>
      </div>
    </div>
  </div>
  <aside class="side-card">
    <div class="company">${escapeHtml(companyLabel)}</div>
    <div class="meta-row"><span class="k">Empresa en ${brandName()}</span><span class="v">${escapeHtml(d.company)}</span></div>
    <div class="meta-row"><span class="k">Fecha de recepción</span><span class="v">${escapeHtml(formatBogota(d.receivedAt))}</span></div>
    ${responsible}
  </aside>
</header>
${renderSections(d) || '<p>Sin datos del reporte.</p>'}
<section class="block">
  <h2>Trazabilidad del caso</h2>
  ${events || '<p>Sin eventos registrados.</p>'}
</section>
<footer>
  <div>
    <div class="confidential">Confidencial — no redistribuir fuera del equipo de farmacovigilancia.</div>
    Expediente generado el ${escapeHtml(formatBogota(d.generatedAt))} por ${escapeHtml(d.generatedBy)}.
  </div>
  <div>${escapeHtml(companyLabel)} · ${brandName()}</div>
</footer>
</body></html>`;
}
