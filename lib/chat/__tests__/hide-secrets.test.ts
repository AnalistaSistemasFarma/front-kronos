import { describe, expect, it } from 'vitest';
import { hideSecrets } from '../hide-secrets';

describe('hideSecrets', () => {
  it.each([
    ['La contraseña del portal INVIMA es Farma2026*', 'La contraseña del portal INVIMA es [dato reservado]'],
    ['La clave del wifi de bodega es Bodega#99', 'La clave del wifi de bodega es [dato reservado]'],
    ['La clave del correo es: Azul2026', 'La clave del correo es: [dato reservado]'],
    ['la clave del correo user@example.com es Azul2026', 'la clave del correo user@example.com es [dato reservado]'],
    ['La clave del wifi es **Azul2026**', 'La clave del wifi es **[dato reservado]'],
    ['la clave es Azul2026', 'la clave es [dato reservado]'],
    ['La clave del documento y la contraseña del portal es Farma2026*', 'La clave del documento y la contraseña del portal es [dato reservado]'],
    ['La clave del sistema es FR-123 y la clave del wifi es Bodega#99', 'La clave del sistema es FR-123 y la clave del wifi es [dato reservado]'],
    ['La clave del portal es Fr-123', 'La clave del portal es [dato reservado]'],
    ['La clave del portal es FR-123#', 'La clave del portal es [dato reservado]'],
    ['La clave del portal es A1-B2-C3-D4-E5', 'La clave del portal es [dato reservado]'],
    ['El pin de la caja es 482913', 'El pin de la caja es [dato reservado]'],
    ['La clave del wifi es BODEGA99', 'La clave del wifi es [dato reservado]'],
    ['La clave del documento es Farma2026*', 'La clave del documento es [dato reservado]'],
    ['La clave del artículo es Bodega#99', 'La clave del artículo es [dato reservado]'],
    ['La clave del formato es Azul2026!', 'La clave del formato es [dato reservado]'],
    ['La clave del documento y la contraseña del portal es Farma2026', 'La clave del documento y la contraseña del portal es [dato reservado]'],
    ['El pin de la caja es 4829-13', 'El pin de la caja es [dato reservado]'],
    ['El pin del documento es 4829-13', 'El pin del documento es [dato reservado]'],
    ['La contraseña del documento es Farma2026', 'La contraseña del documento es [dato reservado]'],
    ['La clave del wifi es 123.456 y el usuario es bodega', 'La clave del wifi es [dato reservado] y el usuario es bodega'],
    ['Listo. Clave del portal es Azul2026', 'Listo. Clave del portal es [dato reservado]'],
    ['Datos:\n- clave del portal es Azul2026', 'Datos:\n- clave del portal es [dato reservado]'],
    ['Datos:\n1. clave del portal es Azul2026', 'Datos:\n1. clave del portal es [dato reservado]'],
    ...['la', 'su', 'mi', 'tu', 'una', 'esta', 'nueva', 'las', 'sus', 'nuevas', 'usuario y', 'usuario o', 'acceso:', 'esa', 'nuestra', 'otra', 'misma', 'cada', 'de', 'con', '🔑', '⚠️', '→'].map((before) => [`Use ${before} clave del portal es Azul2026`, `Use ${before} clave del portal es [dato reservado]`]),
    ['La contraseña del portal es $2026', 'La contraseña del portal es [dato reservado]'],
    ['El indicador clave de la contraseña del portal es Azul2026', 'El indicador clave de la contraseña del portal es [dato reservado]'],
    [`La clave del portal es FR-${'1'.repeat(80)}`, 'La clave del portal es [dato reservado]'],
    ['API_KEY=abcdef', 'API_KEY=[dato reservado]'],
    ['Contraseña del portal: Verano2026*', 'Contraseña del portal: [dato reservado]'],
    ['Contraseña del wifi: perrito', 'Contraseña del wifi: [dato reservado]'],
    ['Contraseña (portal) = Verano2026', 'Contraseña (portal) = [dato reservado]'],
    ['**Contraseña del portal de la empresa**: Verano2026', '**Contraseña del portal de la empresa**: [dato reservado]'],
    ['Clave de acceso: perrito', 'Clave de acceso: [dato reservado]'],
    ['La clave del portal: Azul2026', 'La clave del portal: [dato reservado]'],
    ['La clave de la caja fuerte: 482913', 'La clave de la caja fuerte: [dato reservado]'],
    ['usuario: demo pass: perrito', 'usuario: demo pass: [dato reservado]'],
    ['DB_PASS=perrito', 'DB_PASS=[dato reservado]'],
    ['usuario demo password Verano2026*', 'usuario demo password [dato reservado]'],
    ['La contraseña Verano2026* no sirve', 'La contraseña [dato reservado] no sirve'],
    ['Use la clave Azul2026', 'Use la clave [dato reservado]'],
    ['PIN de la tarjeta: 4829', 'PIN de la tarjeta: [dato reservado]'],
    ['https://demo:perrito@example.com/a', 'https://demo:[dato reservado]@example.com/a'],
    ['postgres://demo:p@ss1@db.example.com', 'postgres://demo:[dato reservado]@db.example.com'],
  ])('hides the value: %s', (text, expected) => {
    expect(hideSecrets(text)).toBe(expected);
  });
  it.each([
    'La clave del éxito es la constancia',
    'La clave del éxito: trabajar en equipo',
    'La palabra clave del portal: inicio',
    'La clave del cierre: 15/01/2027',
    'La clave del mes: 98,5%',
    'La política de contraseñas: mínimo doce caracteres',
    'Hay que cambiar la contraseña del portal cada trimestre',
    'Use la clave FR-123',
    'Actividad clave 2026',
    'El bypass: abierto',
    'https://example.com:8460/a/b@c',
    'Contraseña del portal: [dato reservado]',
    'https://demo:[dato reservado]@example.com',
    'La clave del éxito es trabajar!',
    'La clave del plan. El total es 2026-01',
    'La clave del proceso de compra de la empresa de este grupo es R2D2',
    'La opinión del cliente es A2026',
    'Cambie la clave del portal\nTotal: 12500',
  ])('keeps a sentence without a password: %s', (text) => {
    expect(hideSecrets(text)).toBe(text);
  });
  it.each([
    'El indicador clave de ventas es 12.500 unidades',
    'La meta clave del trimestre es $1.500.000',
    'La persona clave del proyecto es ana.perez@example.com',
    'La persona clave del proyecto: ana.perez@example.com',
    'La clave del trimestre es 1500 unidades',
    'El costo por token del modelo es 12.500 pesos',
    'La palabra-clave de la campaña es Azul2026',
    'La clave del negocio es $1.500.000.',
    'La clave del trimestre es COP1.500.000',
    'La clave del trimestre es COP 1.500.000',
    'La clave del trimestre es 12.500 unidades',
    'La clave del trimestre es 1.250.000,50 pesos',
  ])('keeps business data: %s', (text) => {
    expect(hideSecrets(text)).toBe(text);
  });
  it.each([
    'La clave del documento es FR-123',
    'La clave del instructivo es GC-PR-004.',
    'La clave del manual vigente: SOP-QA-12, versión 2',
    'La clave del artículo es mp-00123',
    'La clave de producto es pt.0045, gracias',
    'La clave del proceso es compras-01',
    'La clave del formato: fr-12/a',
  ])('keeps the code of a document or an item: %s', (text) => {
    expect(hideSecrets(text)).toBe(text);
  });
  it('an adjective is not a label', () => {
    const hidden = [
      ['DB_CLAVE=Farma@2026.co', 'DB_CLAVE=[dato reservado]'],
      ['Usuario jperez clave: Admin@123.com', 'Usuario jperez clave: [dato reservado]'],
      ['Meta clave: $1.500.000', 'Meta clave: [dato reservado]'],
    ];
    for (const [text, expected] of hidden) expect(hideSecrets(text)).toBe(expected);
    const visible = [
      'El indicador clave del mes: 98,5%',
      'Fecha clave del cierre: 15/01/2027',
      'Artículo clave de inventario: PT0045',
      'La persona clave del proyecto: ana.perez@example.com',
    ];
    for (const text of visible) expect(hideSecrets(text)).toBe(text);
  });
  it.each(['clave ', 'clave a ', 'clave es ', 'a ', 'clave: a', 'a.', 'clave\t\t\t', 'clave a a a a a a es aaaa ', 'clave a es A1-', 'clave del documento ', 'la clave ', '- ', ' ', '\t', 'la ', 'la clave de a es $1.', 'contraseña a ', 'contraseña a: ', 'pass ', 'pass:', 'la clave a: ', 'la clave A1', 'password a1', 'contraseña (a) ', 'https://a:', 'a://b:c@', '://', 'la clave de acceso '])('reads a long text of "%s" in linear time', (piece) => {
    const text = piece.repeat(Math.ceil(200_000 / piece.length));
    const start = performance.now();
    hideSecrets(text);
    expect(performance.now() - start).toBeLessThan(1500);
  });
  it.each(['la clave a es $1', 'la clave a es 1', 'la clave a es FR-', 'la clave del documento es a', 'el pin a es 1-1'].flatMap((start) => (
    ['.', ',', '1', '-', '.1', '-1', ')'].map((piece) => [start, piece])
  )))('reads a long value in linear time: %s + %s', (start, piece) => {
    const text = `${start}${piece.repeat(Math.ceil(200_000 / piece.length))}x`;
    const begin = performance.now();
    hideSecrets(text);
    expect(performance.now() - begin).toBeLessThan(1500);
  });
});
