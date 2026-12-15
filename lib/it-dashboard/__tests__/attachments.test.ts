import { describe, expect, it } from 'vitest';
import { cleanFileName, formatSize, parseAttachment } from '../attachments';

const b64 = (s: string) => Buffer.from(s).toString('base64');

describe('asset attachments', () => {
  it('cleans file names (no folders or control characters)', () => {
    expect(cleanFileName('C:\\temp\\Factura 01.pdf')).toBe('Factura 01.pdf');
    expect(cleanFileName('../../etc/a"b<c>.txt')).toBe('abc.txt');
    expect(cleanFileName(`${'x'.repeat(200)}.pdf`)).toHaveLength(150);
  });

  it('accepts allowed types and base64 (with or without data URL prefix)', () => {
    const a = parseAttachment({ fileName: 'informe.pdf', data: `data:application/pdf;base64,${b64('%PDF-1.4')}`, note: ' Mantenimiento ' });
    expect(a.ok).toBe(true);
    if (a.ok) {
      expect(a.mime).toBe('application/pdf');
      expect(a.note).toBe('Mantenimiento');
    }
    expect(parseAttachment({ fileName: 'foto.JPG', data: b64('x') }).ok).toBe(true);
  });

  it('rejects executables, empty, bad base64 and too big', () => {
    expect(parseAttachment({ fileName: 'virus.exe', data: b64('x') }).ok).toBe(false);
    expect(parseAttachment({ fileName: 'a.pdf', data: '' }).ok).toBe(false);
    expect(parseAttachment({ fileName: 'a.pdf', data: '!!!' }).ok).toBe(false);
    const big = Buffer.alloc(8 * 1024 * 1024 + 1).toString('base64');
    const r = parseAttachment({ fileName: 'a.pdf', data: big });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/8 MB/);
  });

  it('formats sizes', () => {
    expect(formatSize(350 * 1024)).toBe('350 KB');
    expect(formatSize(1.5 * 1024 * 1024)).toBe('1,5 MB');
  });
});
