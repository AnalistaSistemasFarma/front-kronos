import { describe, expect, it } from 'vitest';
import { canPreviewFile, describeFileType, formatFileSize, isAppleMobile, splitFileName } from '../file-card';

describe('describeFileType', () => {
  it.each([
    ['a.pdf', 'PDF', 'PDF'],
    ['a.docx', 'Word', 'DOCX'],
    ['a.xlsx', 'Excel', 'XLSX'],
    ['a.pptx', 'PowerPoint', 'PPTX'],
    ['a.txt', 'Texto TXT', 'TXT'],
    ['a.md', 'Texto MD', 'MD'],
    ['a.csv', 'Tabla CSV', 'CSV'],
    ['a.sql', 'Código SQL', 'SQL'],
    ['a.jpeg', 'Imagen JPG', 'JPG'],
    ['a.png', 'Imagen PNG', 'PNG'],
    ['a.mp3', 'Audio MP3', 'MP3'],
    ['a.mp4', 'Video MP4', 'MP4'],
    ['a.zip', 'Comprimido ZIP', 'ZIP'],
    ['a.dwg', 'Archivo DWG', 'DWG'],
    ['a.verylongext', 'Archivo', null],
    ['README', 'Archivo', null],
  ])('%s is «%s»', (name, label, badge) => {
    expect(describeFileType('application/octet-stream', name)).toMatchObject({ label, badge });
  });

  it('uses the declared type when the name has no extension', () => {
    expect(describeFileType('application/pdf', 'informe')).toMatchObject({ label: 'PDF', badge: 'PDF' });
    expect(describeFileType('text/plain; charset=utf-8', 'notas')).toMatchObject({ label: 'Texto TXT' });
  });
});

describe('formatFileSize', () => {
  it.each([
    [0, '0 B'],
    [512, '512 B'],
    [2048, '2 KB'],
    [35_328, '34,5 KB'],
    [1024 * 1024 - 1, '1 MB'],
    [2_411_725, '2,3 MB'],
  ])('%i bytes is %s', (bytes, text) => expect(formatFileSize(bytes)).toBe(text));

  it('is empty when the size is unknown', () => {
    expect(formatFileSize(null)).toBe('');
    expect(formatFileSize(-1)).toBe('');
  });
});

describe('splitFileName', () => {
  it('keeps the extension in the part that never gets cut', () => {
    expect(splitFileName('Transcripcion_Completa_Final.txt')).toEqual({ start: 'Transcripcion_Completa_F', end: 'inal.txt' });
  });
  it('leaves short names whole and never loses characters', () => {
    expect(splitFileName('plan.pdf')).toEqual({ start: 'plan.pdf', end: '' });
    for (const name of ['sin extension pero muy largo', 'Año 2027 – resumen 📊📊📊.docx', '.configuracion-larga', 'a.b.c.d.e.f.g.h.tar.gz']) {
      const { start, end } = splitFileName(name);
      expect(start + end).toBe(name);
    }
  });
});

describe('canPreviewFile', () => {
  const file = (fileName: string, downloadUrl = '/api/chat/attachments/7') => ({ fileName, downloadUrl, contentType: null });
  it('follows the viewer', () => {
    expect(canPreviewFile(file('a.docx'))).toBe(true);
    expect(canPreviewFile(file('a.txt'))).toBe(true);
    expect(canPreviewFile(file('a.zip'))).toBe(false);
    expect(canPreviewFile(file('a.dwg'))).toBe(false);
  });
  it('is false while the file has no URL', () => {
    expect(canPreviewFile(file('a.pdf', ''))).toBe(false);
  });
});

describe('isAppleMobile', () => {
  it('knows an iPhone and an iPad that says it is a Mac', () => {
    expect(isAppleMobile({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5)', maxTouchPoints: 5 })).toBe(true);
    expect(isAppleMobile({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', maxTouchPoints: 5 })).toBe(true);
    expect(isAppleMobile({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', maxTouchPoints: 0 })).toBe(false);
    expect(isAppleMobile({ userAgent: 'Mozilla/5.0 (Linux; Android 15)', maxTouchPoints: 5 })).toBe(false);
  });
});
