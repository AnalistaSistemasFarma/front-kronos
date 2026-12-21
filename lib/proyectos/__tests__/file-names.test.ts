import { describe, expect, it } from 'vitest';
import {
  fileExtension,
  folderLabel,
  nameSuggestion,
  projectDriveSegments,
  replaceFolderPrefix,
  storedDriveName,
  validateFileName,
  validateFolderName,
} from '../file-names';

/* Rename and move of the project files (2026-12-21): pure rules. */

describe('fileExtension', () => {
  it('returns the short extension with its dot, or nothing', () => {
    expect(fileExtension('informe.pdf')).toBe('.pdf');
    expect(fileExtension('archivo.tar.gz')).toBe('.gz');
    expect(fileExtension('.env')).toBe('');
    expect(fileExtension('sin-extension')).toBe('');
    expect(fileExtension('punto.')).toBe('');
    expect(fileExtension('a.extensionlarguisima')).toBe('');
  });
});

describe('validateFileName', () => {
  it('keeps the original extension when the person leaves it out or types another one', () => {
    expect(validateFileName('Informe final', 'a.pdf')).toEqual({ ok: true, name: 'Informe final.pdf' });
    expect(validateFileName('Informe final.docx', 'a.pdf')).toEqual({ ok: true, name: 'Informe final.docx.pdf' });
    expect(validateFileName('Informe.PDF', 'a.pdf')).toEqual({ ok: true, name: 'Informe.pdf' });
    expect(validateFileName('  Acta   de   reunión  ', 'b.DOCX')).toEqual({ ok: true, name: 'Acta de reunión.DOCX' });
  });

  it('a file without extension may stay without one', () => {
    expect(validateFileName('LEAME', 'README')).toEqual({ ok: true, name: 'LEAME' });
    expect(validateFileName('notas.txt', 'README')).toEqual({ ok: true, name: 'notas.txt' });
  });

  it('rejects empty names, OneDrive characters, dots and spaces at the edges, blocked types and long names', () => {
    expect(validateFileName('   ', 'a.pdf')).toMatchObject({ ok: false });
    expect(validateFileName(5, 'a.pdf')).toMatchObject({ ok: false });
    for (const bad of ['a/b', 'a\\b', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'a#b', 'a%b', 'a\u0007b']) {
      expect(validateFileName(bad, 'x.pdf')).toMatchObject({ ok: false, error: expect.stringContaining('No se permiten') });
    }
    expect(validateFileName('.oculto', 'x.pdf')).toMatchObject({ ok: false });
    expect(validateFileName('informe .pdf', 'x.pdf')).toMatchObject({ ok: false });
    expect(validateFileName('final.', 'README')).toMatchObject({ ok: false });
    expect(validateFileName('virus.exe', 'README')).toMatchObject({ ok: false, error: expect.stringContaining('no está permitido') });
    expect(validateFileName('a'.repeat(250), 'x.pdf')).toMatchObject({ ok: false, error: expect.stringContaining('200') });
  });
});

describe('validateFolderName', () => {
  it('accepts one level and rejects slashes, OneDrive characters, dots and long names', () => {
    expect(validateFolderName('  Fichas   técnicas ')).toEqual({ ok: true, name: 'Fichas técnicas' });
    expect(validateFolderName('A/B')).toMatchObject({ ok: false });
    expect(validateFolderName('Lote #3')).toMatchObject({ ok: false });
    expect(validateFolderName('..')).toMatchObject({ ok: false });
    expect(validateFolderName('fin.')).toMatchObject({ ok: false });
    expect(validateFolderName('')).toMatchObject({ ok: false });
    expect(validateFolderName(null)).toMatchObject({ ok: false });
    expect(validateFolderName('x'.repeat(101))).toMatchObject({ ok: false });
  });
});

describe('nameSuggestion', () => {
  it('is null when the name is free and a " (n)" name when it is taken (any case)', () => {
    expect(nameSuggestion('acta.pdf', ['otra.pdf'])).toBeNull();
    expect(nameSuggestion('Acta.pdf', ['acta.pdf'])).toBe('Acta (2).pdf');
    expect(nameSuggestion('acta.pdf', ['acta.pdf', 'ACTA (2).pdf'])).toBe('acta (3).pdf');
  });
});

describe('replaceFolderPrefix', () => {
  it('moves the folder and what is inside it, never a sibling with the same start', () => {
    expect(replaceFolderPrefix('A', 'A', 'B')).toBe('B');
    expect(replaceFolderPrefix('A/x/y', 'A', 'Z/B')).toBe('Z/B/x/y');
    expect(replaceFolderPrefix('A_viejo', 'A', 'B')).toBeNull();
    expect(replaceFolderPrefix(null, 'A', 'B')).toBeNull();
  });
});

describe('projectDriveSegments and storedDriveName', () => {
  it('mirrors the project folders under CHAT-AGENTES/proyectos/<id>, without OneDrive characters', () => {
    expect(projectDriveSegments(44, null)).toEqual(['CHAT-AGENTES', 'proyectos', '44']);
    expect(projectDriveSegments(44, 'Regulatorio/Lote #3')).toEqual(['CHAT-AGENTES', 'proyectos', '44', 'Regulatorio', 'Lote 3']);
    expect(projectDriveSegments(44, '%%')).toEqual(['CHAT-AGENTES', 'proyectos', '44', '_']);
  });

  it('keeps the unique prefix of the stored name, or takes a new one', () => {
    expect(storedDriveName('Informe.pdf', 'a1b2c3d4-viejo.pdf', 'zzzz')).toBe('a1b2c3d4-Informe.pdf');
    expect(storedDriveName('Informe.pdf', 'viejo.pdf', '12345678-aaaa')).toBe('12345678-Informe.pdf');
    expect(storedDriveName('Informe.pdf', null, '---')).toBe('file-Informe.pdf');
    expect(storedDriveName('###', null, 'abc')).toBe('abc-archivo');
  });

  it('folderLabel names the root', () => {
    expect(folderLabel(null)).toBe('Raíz del proyecto');
    expect(folderLabel('A/B')).toBe('A/B');
  });
});
