import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  SGC_AUDIT_REVIEW_REPORT_TITLE,
  auditReviewReportCode,
  auditReviewReportFileName,
  auditReviewReportHtml,
  auditReviewReportSections,
  auditReviewerRoleLabel,
  buildAuditReviewReportPdf,
  integrityText,
  type SgcAuditReviewReportData,
} from '../auditReviewReport';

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
  logoDataUrl: null,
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
    expect(sections.map((s) => s.title)).toEqual(['1. Datos de la revisión', '2. Revisor y firma electrónica', '3. Resultado de la revisión', '4. Integridad del registro']);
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
    expect(valueOf(d, 'Verificado el')?.value).toBe('2026-12-17 10:05 (hora Colombia)');
    const text = JSON.stringify(sections);
    expect(text).not.toMatch(/[«»]/);
  });

  it('a reviewer without a name or SGC position is stated plainly', () => {
    const d = data({ review: { ...review, reviewerName: null, intact: false } });
    expect(valueOf(d, 'Revisor')?.value).toBe('Sin nombre registrado en SynerLink');
    expect(valueOf(d, 'Cargo')?.value).toBe('No registrado en el SGC');
    expect(valueOf(d, 'Estado al emitir el acta')?.style).toBe('alert');
  });

  it('renders the biomedical act layout: header with logo and company, title, code / version / number / date, sections and signature block', () => {
    const logo = 'data:image/png;base64,iVBORw0KGgo=';
    const html = auditReviewReportHtml(data({ logoDataUrl: logo, reviewerPositions: ['JEFE DE CALIDAD'], review: { ...review, observations: 'Línea 1\nLínea <2>' } }));
    expect(html).toContain('<div class="header"><div class="company"><img class="logo" src="data:image/png;base64,iVBORw0KGgo=" alt="ONELATAMPHARMA"><b>ONELATAMPHARMA</b></div>');
    expect(html).toContain('<h1>Acta de revisión del registro de auditoría</h1>');
    expect(html).toContain('Código: ACTA-RA-0007<br>Versión: 1<br>No.: revisión 7<br>Fecha: 17 de diciembre de 2026');
    expect(html).toContain('<th>Observaciones</th><td>Línea 1<br>Línea &lt;2&gt;</td>');
    expect(html).toContain('<td class="hash">' + 'a'.repeat(64));
    expect(html).toContain('<td class="ok">Íntegra:');
    expect(html).toContain('Revisó y firmó electrónicamente</b><br>QA SGC<br>Aseguramiento de Calidad del SGC<br>Cargo: JEFE DE CALIDAD<br>Firma electrónica: 2026-12-16 12:30 (hora Colombia)');
    expect(html).toContain('Generado desde SynerLink · SGC documental. Impreso fuera del sistema es copia no controlada.');
    expect(html).not.toMatch(/[«»]/);
  });

  it('without a logo (or with an unsafe one) the header keeps only the company name', () => {
    for (const logoDataUrl of [null, 'https://evil.example/logo.png', 'data:text/html;base64,PGI+']) {
      const html = auditReviewReportHtml(data({ logoDataUrl, review: { ...review, reviewerName: null } }));
      expect(html).toContain('<div class="company"><b>ONELATAMPHARMA</b></div>');
      expect(html).toContain('firmada electrónicamente por <b>qa.sgc@gsslatam.com</b>');
    }
  });

  it('builds the PDF with the renderer and stamps every page with the emission stamp, page x of y and metadata', async () => {
    let seen = '';
    const twoPages = async (html: string) => {
      seen = html;
      const doc = await PDFDocument.create();
      doc.addPage([595.28, 841.89]);
      doc.addPage([595.28, 841.89]);
      return doc.save();
    };
    const out = await PDFDocument.load(await buildAuditReviewReportPdf(data({ emittedBy: 'Persona con un nombre muy largo para el pie de página (persona.con.nombre.largo@onelatampharma.com) '.repeat(2) }), twoPages));
    expect(seen).toContain('<!doctype html>');
    expect(out.getPageCount()).toBe(2);
    expect(out.getTitle()).toBe(`${SGC_AUDIT_REVIEW_REPORT_TITLE} · ONELATAMPHARMA · ACTA-RA-0007`);
    expect(out.getSubject()).toBe('Revisión 7 del 2026-12-01 al 2026-12-16');
    expect(out.getCreator()).toBe('SynerLink · SGC documental');
    const one = await PDFDocument.load(await buildAuditReviewReportPdf(data(), async () => (await PDFDocument.create().then((d) => (d.addPage(), d))).save()));
    expect(one.getAuthor()).toBe('Ana Pérez (ana@olp.com)');
  });
});
