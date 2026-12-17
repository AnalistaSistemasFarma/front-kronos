import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  SGC_AUDIT_REVIEW_REPORT_TEMPLATE,
  SGC_AUDIT_REVIEW_REPORT_TITLE,
  auditReviewReportCode,
  auditReviewReportFileName,
  auditReviewReportSections,
  auditReviewerRoleLabel,
  buildAuditReviewReportPdf,
  integrityText,
  wrapText,
  type SgcAuditReviewReportData,
} from '../auditReviewReport';
import { normalizeHeaderGrid } from '../headerGrid';

const review = {
  id: 7,
  periodFrom: '2026-12-01',
  periodTo: '2026-12-16',
  reviewerEmail: 'qa.sgc@gsslatam.com',
  reviewerName: 'QA SGC',
  observations: 'Se revisaron los eventos del periodo.',
  conclusion: 'Sin hallazgos.',
  eventsCount: 1234,
  eventsSha256: 'a'.repeat(64),
  signatureHash: 'b'.repeat(64),
  consentVersion: 'sgc-co-ley527-d2364-v1',
  reviewedAt: '2026-12-16T17:30:46.443Z',
  intact: true,
};

const data = (over: Partial<SgcAuditReviewReportData> = {}): SgcAuditReviewReportData => ({
  companyName: 'ONELATAMPHARMA',
  logo: null,
  review,
  reviewerRole: 'Aseguramiento de Calidad del SGC',
  reviewerPositions: [],
  emittedAt: new Date('2026-12-17T15:05:00Z'),
  emittedBy: 'Ana Pérez (ana@olp.com)',
  ...over,
});

const valueOf = (d: SgcAuditReviewReportData, label: string) =>
  auditReviewReportSections(d)
    .flatMap((s) => s.rows)
    .find((r) => r.label === label);

describe('audit review report (acta, COD-11)', () => {
  it('names the document and the downloaded file from the review id and the emission time (Colombia)', () => {
    expect(auditReviewReportCode(7)).toBe('ACTA-RA-0007');
    expect(auditReviewReportCode(12345)).toBe('ACTA-RA-12345');
    expect(auditReviewReportFileName(7, new Date('2026-12-17T15:05:00Z'))).toBe('acta-revision-auditoria-7-2026-12-17-1005.pdf');
  });

  it('labels the reviewer role: Quality first, platform admin only with SGC read access', () => {
    expect(auditReviewerRoleLabel({ canQuality: true, canRead: true }, false)).toBe('Aseguramiento de Calidad del SGC');
    expect(auditReviewerRoleLabel({ canQuality: true, canRead: true }, true)).toBe('Aseguramiento de Calidad del SGC');
    expect(auditReviewerRoleLabel({ canQuality: false, canRead: true }, true)).toBe('Administrador de la plataforma con acceso al SGC');
    expect(auditReviewerRoleLabel({ canQuality: false, canRead: false }, true)).toBe('Sin rol vigente de revisión en el SGC de la empresa');
    expect(auditReviewerRoleLabel(undefined, false)).toBe('Sin rol vigente de revisión en el SGC de la empresa');
  });

  it('states the integrity at emission time as on screen (Íntegra / Alterada)', () => {
    expect(integrityText(true)).toEqual({ value: expect.stringMatching(/^Íntegra:/), style: 'ok' });
    expect(integrityText(false)).toEqual({ value: expect.stringMatching(/^Alterada:/), style: 'alert' });
  });

  it('carries company, period, scope, events, reviewer, signature, result, hashes and emission stamp', () => {
    const d = data({ reviewerPositions: ['JEFE DE CALIDAD', 'AUDITOR INTERNO'] });
    const sections = auditReviewReportSections(d);
    expect(sections.map((s) => s.title)).toEqual(['1. Datos de la revisión', '2. Revisor y firma electrónica', '3. Resultado de la revisión', '4. Integridad del registro', '5. Emisión del acta']);
    expect(valueOf(d, 'Empresa')?.value).toBe('ONELATAMPHARMA');
    expect(valueOf(d, 'Periodo revisado')?.value).toBe('Del 2026-12-01 al 2026-12-16 (días completos, hora Colombia)');
    expect(valueOf(d, 'Alcance revisado')?.value).toContain('sin filtros de usuario, documento ni acción');
    expect(valueOf(d, 'Eventos revisados')?.value).toBe((1234).toLocaleString('es-CO'));
    expect(valueOf(d, 'Revisor')?.value).toBe('QA SGC');
    expect(valueOf(d, 'Rol')?.value).toBe('Aseguramiento de Calidad del SGC');
    expect(valueOf(d, 'Cargo')?.value).toBe('JEFE DE CALIDAD, AUDITOR INTERNO');
    expect(valueOf(d, 'Fecha y hora de la firma')?.value).toBe('2026-12-16 12:30 (hora Colombia)');
    expect(valueOf(d, 'Consentimiento aceptado')?.value).toContain('sgc-co-ley527-d2364-v1');
    expect(valueOf(d, 'Observaciones')?.value).toBe(review.observations);
    expect(valueOf(d, 'Conclusión')?.value).toBe(review.conclusion);
    expect(valueOf(d, 'Huella SHA-256 de los eventos revisados')).toEqual({ label: 'Huella SHA-256 de los eventos revisados', value: 'a'.repeat(64), style: 'hash' });
    expect(valueOf(d, 'Huella SHA-256 de la revisión firmada')?.value).toBe('b'.repeat(64));
    expect(valueOf(d, 'Estado al emitir el acta')?.style).toBe('ok');
    expect(valueOf(d, 'Emitida por')?.value).toBe('Ana Pérez (ana@olp.com)');
    expect(valueOf(d, 'Fecha de emisión')?.value).toBe('2026-12-17 10:05 (hora Colombia)');
    const text = JSON.stringify(sections);
    expect(text).not.toMatch(/[«»]/);
  });

  it('a reviewer without a name or SGC position is stated plainly', () => {
    const d = data({ review: { ...review, reviewerName: null, intact: false } });
    expect(valueOf(d, 'Revisor')?.value).toBe('Sin nombre registrado en SynerLink');
    expect(valueOf(d, 'Cargo')?.value).toBe('No registrado en el SGC');
    expect(valueOf(d, 'Estado al emitir el acta')?.style).toBe('alert');
  });

  it('uses a valid header grid of the SGC header editor (logo, name, code/version/page, company, emission)', () => {
    const grid = SGC_AUDIT_REVIEW_REPORT_TEMPLATE.grid!;
    expect(grid.cells.map((c) => c.field)).toEqual(['logo', 'nombre', 'codigo_version_pagina', 'empresa', 'fecha_emision', 'proceso_tipo']);
    expect(grid.rows.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(142);
    // Same rules as the header editor; the only gap is the signature boxes of a controlled document, which an acta does not carry.
    expect(() => normalizeHeaderGrid(grid)).toThrow(/^Al encabezado le falta la firma de quien elaboró, la firma de quien revisó, la firma de quien aprobó\.$/);
  });

  it('wraps text keeping paragraphs and cutting words longer than a line', async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    expect(wrapText('uno dos\ntres', font, 8.5, 400)).toEqual(['uno dos', 'tres']);
    const long = wrapText('x'.repeat(300), font, 8.5, 100);
    expect(long.length).toBeGreaterThan(2);
    long.forEach((l) => expect(font.widthOfTextAtSize(l, 8.5)).toBeLessThanOrEqual(100));
    expect(wrapText('palabra ' + 'y'.repeat(80), font, 8.5, 100)[0]).toBe('palabra');
    expect(wrapText('', font, 8.5, 100)).toEqual(['']);
    expect(wrapText('fin\n\n', font, 8.5, 100)).toEqual(['fin']);
  });

  it('builds a one-page A4 PDF with the company logo and metadata', async () => {
    const bytes = fs.readFileSync(path.join(process.cwd(), 'public/brands/olp/olp-logo.png'));
    const out = await PDFDocument.load(await buildAuditReviewReportPdf(data({ logo: { bytes: new Uint8Array(bytes), kind: 'png' } })));
    expect(out.getPageCount()).toBe(1);
    expect(out.getTitle()).toBe(`${SGC_AUDIT_REVIEW_REPORT_TITLE} · ONELATAMPHARMA · ACTA-RA-0007`);
    expect(out.getAuthor()).toBe('Ana Pérez (ana@olp.com)');
    expect(out.getSubject()).toBe('Revisión 7 del 2026-12-01 al 2026-12-16');
    const { width, height } = out.getPage(0).getSize();
    expect([Math.round(width), Math.round(height)]).toEqual([595, 842]);
  });

  it('long observations continue on further pages; an unreadable logo does not block the report', async () => {
    const observations = Array.from({ length: 140 }, (_, i) => `Línea ${i + 1} de observaciones de la revisión periódica del registro de auditoría.`).join('\n');
    const out = await PDFDocument.load(
      await buildAuditReviewReportPdf(data({ logo: { bytes: new Uint8Array([1, 2, 3]), kind: 'jpg' }, review: { ...review, observations, intact: false } }))
    );
    expect(out.getPageCount()).toBeGreaterThan(1);
  });
});
