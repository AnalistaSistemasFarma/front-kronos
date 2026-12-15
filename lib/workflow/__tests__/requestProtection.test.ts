import { describe, expect, it } from 'vitest';
import { viewableInline } from '../requestProtection';

/** View without download (2026-11-24): only PDFs and images open in the secure viewer. */
describe('Restricted workflows · view-only attachments', () => {
  it('PDFs and images open inline; Word, Excel and archives do not', () => {
    expect(viewableInline('Informe auditoría AU-0001.pdf')).toBe(true);
    expect(viewableInline('evidencia.JPG')).toBe(true);
    expect(viewableInline('archivo', 'application/pdf')).toBe(true);
    expect(viewableInline('plan.docx')).toBe(false);
    expect(viewableInline('lista.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBe(false);
    expect(viewableInline('soportes.zip')).toBe(false);
  });
});
