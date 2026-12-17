import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { SgcHeaderGrid } from './headerGrid';
import { SGC_DEFAULT_HEADER_TEMPLATE, type SgcHeaderTemplateConfig } from './headerTemplates';
import { emissionText } from './masterListExport';
import { SGC_A4_PORTRAIT, drawInstitutionalHeaders } from './pdf/institutional';
import { SGC_SIGNATURE_AUTH_METHOD_LABEL } from './signature/consent';
import { formatBogotaDateTime, toWinAnsiSafe } from './watermark';

/**
 * AUDIT REVIEW REPORT (COD-11, URS-AUD-05): the PDF record ("acta") of one
 * signed periodic review of the company audit trail (sgc.audit_review).
 *
 * Same design standard as the other SGC PDFs: the institutional header drawn
 * by drawInstitutionalHeaders (company logo from sgc.company_config, document
 * name, code / version / page x of y, emission date), the same ink and line
 * colors, Helvetica, and the master list footer (emission stamp + page x of y).
 * Content building is pure (tested with Vitest); the data is read in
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
  logo: { bytes: Uint8Array; kind: 'png' | 'jpg' } | null;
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
        { label: 'Revisor', value: r.reviewerName ?? 'Sin nombre registrado en SynerLink' },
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
    {
      title: '5. Emisión del acta',
      rows: [
        { label: 'Emitida por', value: d.emittedBy },
        { label: 'Fecha de emisión', value: bogota(d.emittedAt) },
      ],
    },
  ];
}

export const SGC_AUDIT_REVIEW_REPORT_NOTE =
  'Esta acta reproduce la revisión periódica firmada electrónicamente en SynerLink. La firma se hizo con reautenticación y aceptación del consentimiento de firma electrónica. La revisión firmada no se puede modificar ni borrar. La huella SHA-256 permite comprobar que el registro no cambió después de la firma.';

// Header of the first page: logo | document name | code, version and page;
// company | emission date; process and document type.
const REPORT_GRID: SgcHeaderGrid = {
  columns: [1, 1, 1, 1],
  rows: [54, 22, 18],
  cells: [
    { row: 0, col: 0, rowSpan: 1, colSpan: 1, field: 'logo', align: 'center' },
    { row: 0, col: 1, rowSpan: 1, colSpan: 2, field: 'nombre' },
    { row: 0, col: 3, rowSpan: 1, colSpan: 1, field: 'codigo_version_pagina' },
    { row: 1, col: 0, rowSpan: 1, colSpan: 2, field: 'empresa', label: 'EMPRESA:' },
    { row: 1, col: 2, rowSpan: 1, colSpan: 2, field: 'fecha_emision', label: '' },
    { row: 2, col: 0, rowSpan: 1, colSpan: 4, field: 'proceso_tipo' },
  ],
};

export const SGC_AUDIT_REVIEW_REPORT_TEMPLATE: SgcHeaderTemplateConfig = { ...SGC_DEFAULT_HEADER_TEMPLATE, grid: REPORT_GRID };

const INK = rgb(0.1, 0.12, 0.16);
const MUTED = rgb(0.4, 0.43, 0.48);
const LINE = rgb(0.35, 0.38, 0.42);
const LABEL_BG = rgb(0.95, 0.96, 0.97);
const OK = rgb(0.08, 0.45, 0.22);
const ALERT = rgb(0.75, 0.1, 0.1);
const MARGIN_X = 36;
const BOTTOM = 46;
const FIRST_TOP = 28 + 54 + 22 + 18 + 18;
const OTHER_TOP = 28 + 28 + 18;
const LABEL_W = 160;
const SIZE = 8.5;
const LEADING = 11;
const PAD = 4;

/** Splits text into lines that fit `width` (keeps paragraph breaks; words longer than a line are cut). */
export function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of (text ?? '').split(/\r?\n/)) {
    let line = '';
    for (const word of toWinAnsiSafe(paragraph).split(/\s+/).filter(Boolean)) {
      let w = word;
      while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
        let cut = w.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > width) cut--;
        if (line) lines.push(line);
        lines.push(w.slice(0, cut));
        line = '';
        w = w.slice(cut);
      }
      const next = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(next, size) > width && line) {
        lines.push(line);
        line = w;
      } else line = next;
    }
    lines.push(line);
  }
  while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Builds the report PDF (A4 portrait). */
export async function buildAuditReviewReportPdf(d: SgcAuditReviewReportData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const code = auditReviewReportCode(d.review.id);
  pdf.setTitle(`${SGC_AUDIT_REVIEW_REPORT_TITLE} · ${d.companyName} · ${code}`);
  pdf.setAuthor(d.emittedBy);
  pdf.setSubject(`Revisión ${d.review.id} del ${d.review.periodFrom} al ${d.review.periodTo}`);
  pdf.setCreator('SynerLink · SGC documental');
  pdf.setCreationDate(d.emittedAt);
  const fonts = { regular: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
  const mono = await pdf.embedFont(StandardFonts.Courier);
  const { width, height } = SGC_A4_PORTRAIT;
  const contentW = width - MARGIN_X * 2;
  const valueW = contentW - LABEL_W;
  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;

  const newPage = () => {
    page = pdf.addPage([width, height]);
    y = height - (pages.length === 0 ? FIRST_TOP : OTHER_TOP);
    pages.push(page);
  };
  const ensure = (needed: number) => {
    if (y - needed < BOTTOM) newPage();
  };

  const drawRow = (row: SgcReportRow) => {
    const valueFont = row.style === 'hash' ? mono : row.style === 'ok' || row.style === 'alert' ? fonts.bold : fonts.regular;
    const color = row.style === 'ok' ? OK : row.style === 'alert' ? ALERT : INK;
    const labelLines = wrapText(row.label, fonts.bold, SIZE, LABEL_W - PAD * 2);
    let valueLines = wrapText(row.value, valueFont, SIZE, valueW - PAD * 2);
    // Long values (observations) continue on the next page, keeping the label.
    while (valueLines.length) {
      ensure(LEADING + PAD * 2);
      const fit = Math.max(1, Math.floor((y - BOTTOM - PAD * 2) / LEADING));
      const chunk = valueLines.slice(0, fit);
      valueLines = valueLines.slice(fit);
      const lines = Math.max(chunk.length, labelLines.length);
      const h = lines * LEADING + PAD * 2;
      page.drawRectangle({ x: MARGIN_X, y: y - h, width: LABEL_W, height: h, color: LABEL_BG, borderColor: LINE, borderWidth: 0.5 });
      page.drawRectangle({ x: MARGIN_X + LABEL_W, y: y - h, width: valueW, height: h, borderColor: LINE, borderWidth: 0.5 });
      labelLines.forEach((t, i) => page.drawText(t, { x: MARGIN_X + PAD, y: y - PAD - SIZE - i * LEADING + 1, size: SIZE, font: fonts.bold, color: INK }));
      chunk.forEach((t, i) => page.drawText(t, { x: MARGIN_X + LABEL_W + PAD, y: y - PAD - SIZE - i * LEADING + 1, size: SIZE, font: valueFont, color }));
      y -= h;
    }
  };

  newPage();
  page.drawText(toWinAnsiSafe(SGC_AUDIT_REVIEW_REPORT_TITLE.toUpperCase()), { x: MARGIN_X, y: y - 4, size: 12, font: fonts.bold, color: INK });
  y -= 22;
  for (const section of auditReviewReportSections(d)) {
    ensure(18 + LEADING + PAD * 2);
    y -= 6;
    page.drawText(toWinAnsiSafe(section.title), { x: MARGIN_X, y: y - 10, size: 10, font: fonts.bold, color: INK });
    y -= 16;
    for (const row of section.rows) drawRow(row);
  }
  const note = wrapText(SGC_AUDIT_REVIEW_REPORT_NOTE, fonts.regular, 7.5, contentW);
  ensure(note.length * 10 + 14);
  y -= 14;
  note.forEach((t, i) => page.drawText(t, { x: MARGIN_X, y: y - i * 10, size: 7.5, font: fonts.regular, color: MUTED }));

  await drawInstitutionalHeaders(
    pdf,
    pages,
    {
      company: d.companyName,
      title: SGC_AUDIT_REVIEW_REPORT_TITLE,
      code,
      versionLabel: SGC_AUDIT_REVIEW_REPORT_VERSION,
      process: 'Aseguramiento de Calidad · Registro de auditoría del SGC',
      documentType: 'Acta',
      elaboro: [],
      reviso: [],
      aprobo: [],
      emissionText: `FECHA DE EMISIÓN: ${bogota(d.emittedAt)}`,
      logo: d.logo,
      template: SGC_AUDIT_REVIEW_REPORT_TEMPLATE,
    },
    fonts
  );
  const stamp = emissionText({ emittedAt: d.emittedAt, emittedBy: d.emittedBy });
  pages.forEach((p, i) => {
    const footer = wrapText(`${stamp} · Página ${i + 1} de ${pages.length}`, fonts.regular, 7, contentW)[0];
    p.drawLine({ start: { x: MARGIN_X, y: BOTTOM - 12 }, end: { x: width - MARGIN_X, y: BOTTOM - 12 }, thickness: 0.4, color: LINE });
    p.drawText(footer, { x: MARGIN_X, y: BOTTOM - 24, size: 7, font: fonts.regular, color: MUTED });
  });
  return pdf.save();
}
