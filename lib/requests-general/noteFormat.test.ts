import { describe, expect, it } from 'vitest';
import { isRichNote } from './noteFormat';

describe('isRichNote', () => {
  it('detects a Markdown table written by an agent', () => {
    const note = 'Revisión preliminar IA (Lexa)\n\n| Concepto | Resultado |\n|---|---|\n| Proveedor y NIT | TRANSPORTES EJEMPLO S.A.S. |';
    expect(isRichNote(note)).toBe(true);
  });

  it('detects an OpenUI block', () => {
    expect(isRichNote('Resumen\n\n```openui\nroot = Card([])\n```')).toBe(true);
  });

  it('detects headings, lists, bold, links and quotes', () => {
    expect(isRichNote('## Observaciones')).toBe(true);
    expect(isRichNote('Pendientes:\n- póliza\n- cámara')).toBe(true);
    expect(isRichNote('1. Revisar la oferta')).toBe(true);
    expect(isRichNote('Queda **por definir** la póliza')).toBe(true);
    expect(isRichNote('Ver [contrato](https://example.com/c.docx)')).toBe(true);
    expect(isRichNote('> Nota de Jurídica')).toBe(true);
  });

  it('keeps plain notes as plain text', () => {
    expect(isRichNote('Buen día, adjunto la cámara de comercio.\nQuedo atenta.')).toBe(false);
    expect(isRichNote('Se aprueba con un costo de $1.200.000 - pago a 30 días')).toBe(false);
    expect(isRichNote('')).toBe(false);
    expect(isRichNote(null)).toBe(false);
  });
});
