import { describe, expect, it } from 'vitest';
import { hideSecrets } from '../hide-secrets';

describe('hideSecrets', () => {
  it.each([
    ['La contraseña del portal INVIMA es Farma2026*', 'La contraseña del portal INVIMA es [dato reservado]'],
    ['La clave del wifi de bodega es Bodega#99', 'La clave del wifi de bodega es [dato reservado]'],
    ['Clave del portal de pruebas: abc*def9, gracias', 'Clave del portal de pruebas: [dato reservado] gracias'],
    ['el token del servicio = x1y2z3', 'el token del servicio = [dato reservado]'],
    ['La clave del correo es: Azul2026', 'La clave del correo es: [dato reservado]'],
    ['la clave del correo user@example.com es Azul2026', 'la clave del correo user@example.com es [dato reservado]'],
    ['La clave del wifi es **Azul2026**', 'La clave del wifi es **[dato reservado]'],
    ['la clave es Azul2026', 'la clave es [dato reservado]'],
    ['API_KEY=abcdef', 'API_KEY=[dato reservado]'],
  ])('hides the value: %s', (text, expected) => {
    expect(hideSecrets(text)).toBe(expected);
  });
  it.each([
    'La clave del éxito es la constancia',
    'La clave del éxito es trabajar!',
    'La clave del plan. El total es 2026-01',
    'La clave del proceso de compra de la empresa de este grupo es R2D2',
    'La opinión del cliente es A2026',
    'Cambie la clave del portal\nTotal: 12500',
  ])('keeps a sentence without a password: %s', (text) => {
    expect(hideSecrets(text)).toBe(text);
  });
  it.each(['clave ', 'clave a ', 'clave es ', 'a ', 'clave: a', 'a.', 'clave\t\t\t', 'clave a a a a a a es aaaa '])('reads a long text of "%s" in linear time', (piece) => {
    const text = piece.repeat(Math.ceil(200_000 / piece.length));
    const start = performance.now();
    hideSecrets(text);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
