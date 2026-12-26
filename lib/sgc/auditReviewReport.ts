import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { emissionText } from './masterListExport';
import type { SgcHtmlToPdf } from './pdf/render';
import { SGC_SIGNATURE_AUTH_METHOD_LABEL } from './signature/consent';
import { formatBogotaDateTime, toWinAnsiSafe } from './watermark';
import { brandName, brandText } from '../brand/config';

/**
 * AUDIT REVIEW REPORT (COD-11, URS-AUD-05): the PDF record ("acta") of one
 * signed periodic review of the company audit trail (sgc.audit_review).
 *
 * Same design standard as the biomedical acts (FR-001 / FR-002 / FR-010,
 * lib/biomedica/acts.ts): an HTML document rendered by the SGC PDF renderer
 * (htmlToPdf) with the three-column bordered header (company with its logo,
 * title, code / version / number / date), Calibri, bordered tables with the
 * light header color, a signature block and the SynerLink footer note. Each
 * page is then stamped with the emission stamp and page x of y (as the master
 * list PDF). Content building is pure (tested with Vitest); the data is read in
 * lib/sgc/db/companyAudit.ts.
 */

export const SGC_AUDIT_REVIEW_REPORT_TITLE = 'Acta de revisión del registro de auditoría';
export const SGC_AUDIT_REVIEW_REPORT_VERSION = '1';

export interface SgcAuditReviewReportReview {
  id: number;
  periodFrom: string;
  periodTo: string;
  reviewerEmail: string;
  reviewerName: string | null;
  observations: string;
  conclusion: string;
  eventsCount: number;
  eventsSha256: string;
  signatureHash: string;
  consentVersion: string;
  reviewedAt: string;
  intact: boolean;
}

export interface SgcAuditReviewReportData {
  companyName: string;
  /** Company logo as a data URL (PNG, JPEG or SVG), or null. */
  logoDataUrl: string | null;
  review: SgcAuditReviewReportReview;
  /** Role of the reviewer in the company SGC (resolved when the report is emitted). */
  reviewerRole: string;
  /** SGC positions (cargos) of the reviewer in the company, if Quality registered them. */
  reviewerPositions: readonly string[];
  emittedAt: Date;
  emittedBy: string;
}

/** Document code of the report, e.g. ACTA-RA-0001 (one per signed review). */
export function auditReviewReportCode(idReview: number): string {
  return `ACTA-RA-${String(idReview).padStart(4, '0')}`;
}

/** Download file name, e.g. acta-revision-auditoria-1-2026-12-17-1005.pdf. */
export function auditReviewReportFileName(idReview: number, emittedAt: Date): string {
  const stamp = formatBogotaDateTime(emittedAt).replace(' ', '-').replace(':', '');
  return `acta-revision-auditoria-${idReview}-${stamp}.pdf`;
}

/** Role label: Quality of the company first; a platform admin only reviews with SGC read access. */
export function auditReviewerRoleLabel(entry: { canQuality: boolean; canRead: boolean } | null | undefined, platformAdmin: boolean): string {
  if (entry?.canQuality) return 'Aseguramiento de Calidad del SGC';
  if (platformAdmin && entry?.canRead) return 'Administrador de la plataforma con acceso al SGC';
  return 'Sin rol vigente de revisión en el SGC de la empresa';
}

export type SgcReportValueStyle = 'text' | 'hash' | 'ok' | 'alert';

export interface SgcReportRow {
  label: string;
  value: string;
  style?: SgcReportValueStyle;
}

export interface SgcReportSection {
  title: string;
  rows: SgcReportRow[];
}

const bogota = (iso: string | Date) => `${formatBogotaDateTime(typeof iso === 'string' ? new Date(iso) : iso)} (hora Colombia)`;

/** Integrity text at emission time (same rule as the Íntegra / Alterada badge on screen). */
export function integrityText(intact: boolean): { value: string; style: SgcReportValueStyle } {
  return intact
    ? { value: 'Íntegra: la huella calculada coincide con la huella registrada al firmar.', style: 'ok' }
    : { value: 'Alterada: la huella calculada no coincide con la huella registrada al firmar. El registro cambió después de la firma.', style: 'alert' };
}

/** Sections and rows of the report, in reading order. */
export function auditReviewReportSections(d: SgcAuditReviewReportData): SgcReportSection[] {
  const r = d.review;
  const integrity = integrityText(r.intact);
  return [
    {
      title: '1. Datos de la revisión',
      rows: [
        { label: 'Empresa', value: d.companyName },
        { label: 'Número de la revisión', value: String(r.id) },
        { label: 'Periodo revisado', value: `Del ${r.periodFrom} al ${r.periodTo} (días completos, hora Colombia)` },
        { label: 'Alcance revisado', value: 'Todos los eventos del registro de auditoría del SGC de la empresa en el periodo, sin filtros de usuario, documento ni acción.' },
        { label: 'Eventos revisados', value: r.eventsCount.toLocaleString('es-CO') },
      ],
    },
    {
      title: '2. Revisor y firma electrónica',
      rows: [
        { label: 'Revisor', value: r.reviewerName ?? brandText('Sin nombre registrado en SynerLink') },
        { label: 'Correo', value: r.reviewerEmail },
        { label: 'Rol', value: d.reviewerRole },
        { label: 'Cargo', value: d.reviewerPositions.length ? d.reviewerPositions.join(', ') : 'No registrado en el SGC' },
        { label: 'Fecha y hora de la firma', value: bogota(r.reviewedAt) },
        { label: 'Método de firma', value: SGC_SIGNATURE_AUTH_METHOD_LABEL },
        { label: 'Consentimiento aceptado', value: `Firma electrónica del SGC, versión ${r.consentVersion}` },
      ],
    },
    {
      title: '3. Resultado de la revisión',
      rows: [
        { label: 'Observaciones', value: r.observations },
        { label: 'Conclusión', value: r.conclusion },
      ],
    },
    {
      title: '4. Integridad del registro',
      rows: [
        { label: 'Huella SHA-256 de los eventos revisados', value: r.eventsSha256, style: 'hash' },
        { label: 'Huella SHA-256 de la revisión firmada', value: r.signatureHash, style: 'hash' },
        { label: 'Estado al emitir el acta', value: integrity.value, style: integrity.style },
        { label: 'Verificado el', value: bogota(d.emittedAt) },
      ],
    },
  ];
}

export const SGC_AUDIT_REVIEW_REPORT_NOTE =
  brandText('Esta acta reproduce la revisión periódica firmada electrónicamente en SynerLink. La firma se hizo con reautenticación y aceptación del consentimiento de firma electrónica. La revisión firmada no se puede modificar ni borrar. La huella SHA-256 permite comprobar que el registro no cambió después de la firma.');

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const multiline = (v: string) => esc(v).replace(/\r?\n/g, '<br>');
const SAFE_LOGO = /^data:image\/(png|jpeg|jpg|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

function rowHtml(r: SgcReportRow): string {
  const cls = r.style ? ` class="${r.style}"` : '';
  return `<tr><th>${esc(r.label)}</th><td${cls}>${multiline(r.value)}</td></tr>`;
}

/** HTML of the report (the route turns it into a PDF with htmlToPdf). */
export function auditReviewReportHtml(d: SgcAuditReviewReportData): string {
  const r = d.review;
  const code = auditReviewReportCode(r.id);
  const date = d.emittedAt.toLocaleDateString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: 'long', year: 'numeric' });
  const logo = d.logoDataUrl && SAFE_LOGO.test(d.logoDataUrl) ? `<img class="logo" src="${d.logoDataUrl}" alt="${esc(d.companyName)}">` : '';
  const sections = auditReviewReportSections(d)
    .map((s) => `<h2>${esc(s.title)}</h2><table class="kv"><tbody>${s.rows.map(rowHtml).join('')}</tbody></table>`)
    .join('');
  const positions = d.reviewerPositions.length ? `<br>Cargo: ${esc(d.reviewerPositions.join(', '))}` : '';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(SGC_AUDIT_REVIEW_REPORT_TITLE)} ${esc(code)}</title><style>
@page { size: A4; margin: 1.5cm 1.4cm 2cm; }
body { font-family: Calibri, 'Segoe UI', Arial, sans-serif; font-size: 9.5pt; color: #1a1a1a; margin: 0; }
.header { display: grid; grid-template-columns: 1fr 2fr 1fr; border: 1px solid #555; margin-bottom: 10pt; }
.header div { padding: 5pt; border-right: 1px solid #555; } .header div:last-child { border-right: 0; font-size: 8.5pt; }
.header .company { text-align: center; } .header .logo { display: block; max-width: 100%; max-height: 48pt; margin: 0 auto 3pt; object-fit: contain; }
.header .title { display: flex; align-items: center; justify-content: center; }
.header h1 { font-size: 12pt; margin: 0; text-align: center; text-transform: uppercase; }
table { border-collapse: collapse; width: 100%; } th, td { border: 1px solid #999; padding: 3pt 4pt; text-align: left; vertical-align: top; }
th { background: #eef2f6; } tr { break-inside: avoid; }
table.kv th { width: 32%; font-weight: bold; }
td.hash { font-family: Consolas, 'Courier New', monospace; font-size: 8.5pt; word-break: break-all; }
td.ok { color: #13703a; font-weight: bold; } td.alert { color: #b3161b; font-weight: bold; }
h2 { font-size: 10.5pt; margin: 10pt 0 3pt; }
.signs { display: grid; grid-template-columns: 1fr 1fr; gap: 24pt; margin-top: 24pt; break-inside: avoid; } .signs div { border-top: 1px solid #333; padding-top: 4pt; font-size: 9pt; }
.footer { margin-top: 12pt; font-size: 8pt; color: #666; break-inside: avoid; }
</style></head><body>
<div class="header"><div class="company">${logo}<b>${esc(d.companyName)}</b></div><div class="title"><h1>${esc(SGC_AUDIT_REVIEW_REPORT_TITLE)}</h1></div>
<div>Código: ${esc(code)}<br>Versión: ${esc(SGC_AUDIT_REVIEW_REPORT_VERSION)}<br>No.: revisión ${r.id}<br>Fecha: ${esc(date)}</div></div>
<p>Se deja constancia de la revisión periódica del registro de auditoría del SGC de <b>${esc(d.companyName)}</b> del ${esc(r.periodFrom)} al ${esc(r.periodTo)}, firmada electrónicamente por <b>${esc(r.reviewerName ?? r.reviewerEmail)}</b>.</p>
${sections}
<div class="signs">
<div><b>Revisó y firmó electrónicamente</b><br>${esc(r.reviewerName ?? r.reviewerEmail)}<br>${esc(d.reviewerRole)}${positions}<br>Firma electrónica: ${esc(bogota(r.reviewedAt))}</div>
<div><b>Emitió el acta</b><br>${esc(d.emittedBy)}<br>Fecha de emisión: ${esc(bogota(d.emittedAt))}</div>
</div>
<div class="footer">${esc(SGC_AUDIT_REVIEW_REPORT_NOTE)}<br>Generado desde ${brandName()} · SGC documental. Impreso fuera del sistema es copia no controlada.</div>
</body></html>`;
}

/** Stamps every page with the emission stamp and page x of y (same footer line as the master list PDF). */
export async function stampReportFooter(pdfBytes: Uint8Array, stamp: string, meta: { title: string; author: string; subject: string; createdAt: Date }): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(pdfBytes);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const { width } = p.getSize();
    const text = toWinAnsiSafe(`${stamp} · Página ${i + 1} de ${pages.length}`);
    let size = 7;
    while (size > 5 && font.widthOfTextAtSize(text, size) > width - 80) size -= 0.25;
    p.drawText(text, { x: 40, y: 22, size, font, color: rgb(0.4, 0.43, 0.48) });
  });
  pdf.setTitle(meta.title);
  pdf.setAuthor(meta.author);
  pdf.setSubject(meta.subject);
  pdf.setCreator(brandText('SynerLink · SGC documental'));
  pdf.setCreationDate(meta.createdAt);
  return pdf.save();
}

/** Builds the report PDF: HTML rendered by the SGC renderer, then the footer stamp on every page. */
export async function buildAuditReviewReportPdf(d: SgcAuditReviewReportData, toPdf: SgcHtmlToPdf): Promise<Uint8Array> {
  const rendered = await toPdf(auditReviewReportHtml(d));
  return stampReportFooter(rendered, emissionText({ emittedAt: d.emittedAt, emittedBy: d.emittedBy }), {
    title: `${SGC_AUDIT_REVIEW_REPORT_TITLE} · ${d.companyName} · ${auditReviewReportCode(d.review.id)}`,
    author: d.emittedBy,
    subject: `Revisión ${d.review.id} del ${d.review.periodFrom} al ${d.review.periodTo}`,
    createdAt: d.emittedAt,
  });
}
