import { describe, expect, it } from 'vitest';
import { hideSecrets } from '../../chat/hide-secrets';
import { hasPersonalData } from '../personal-data';

/** The names are invented. */
describe('hasPersonalData: what belongs to a named person', () => {
  it.each([
    'El paciente Pedro Quintero requiere letrozol',
    'PQRS del paciente Pedro Quintero por demora',
    'Pedido 4512 para el paciente Pedro Quintero',
    'Atención al paciente: Pedro Quintero requiere letrozol',
    'Paciente: Pedro Quintero',
    '**Paciente:** Pedro Quintero',
    'PACIENTE: PEDRO QUINTERO',
    'El paciente Yurleidy Quintana requiere letrozol',
    'Paciente Yurleidy Quintana',
    '| Paciente | Ciudad |\n|---|---|\n| Pedro Quintero | Cali |',
    'Queja de acoso laboral contra Pedro Quintero',
    'Queja de acoso laboral contra la señora Ana Quintero',
    'Terminación del contrato de Pedro Quintero',
    'Terminación de contrato de Pedro Quintero',
    'Terminación del contrato laboral del empleado Pedro Quintero',
    'Contrato de Pedro Quintero por $5.000.000 mensuales',
    'Contrato de Pedro Quintero por 5 millones',
    'Préstamo para Pedro Quintero por $3.000.000',
    'Préstamo al empleado Pedro Quintero por 3.000.000',
    'Pedro Quintero 1020456789',
    'Pedro Quintero 1.020.456.789',
    'Pedro Quintero (71345678), área compras',
    'Pedro Quintero identificado con 1020456789',
    'Pedido 4512 para Pedro Quintero 1020456789',
    '| Pedro Quintero | 1020456789 |',
    '| Pedro Quintero | 5.200.000 |\n| Luis Gómez | 4.100.000 |',
    '| Nombre | Valor |\n|---|---|\n| Pedro Quintero | $ 5.200.000 |\n| Total | $ 5.200.000 |',
    '| 1 | Pedro Quintero | 5.200.000 |',
    'Pedro Quintero\t5.200.000\nLuis Gómez\t4.100.000',
    '| Vendedor | Ventas |\n|---|---|\n| Luis Gómez | 45.000.000 |\n\n| Pedro Quintero | 5.200.000 |',
  ])('refuses: %s', (text) => expect(hasPersonalData(text)).toBe(true));

  it.each([
    'Programa de pacientes de Laboratorios Ryan',
    'Programa Paciente Seguro',
    'El paciente recibe el medicamento en 3 días',
    'Paciente Hospital San José',
    'Atención al paciente: Luis Gómez aprobó la compra',
    'Política de acoso laboral de Laboratorios Ryan',
    'Terminación del contrato de arrendamiento de la bodega',
    'Terminación del contrato de Soluciones Andinas SAS',
    'Contrato de Soluciones Andinas SAS por $5.000.000 mensuales',
    'Contrato del proveedor Luis Gómez por $5.000.000',
    'Préstamo de Bancolombia por $300.000.000',
    'Orden de compra 308, proveedor Soluciones Andinas SAS, NIT 900123456-1, total $ 4.500.000',
    'Solicitud 10259 creada por Luis Gómez el 2026-12-21',
    'Factura 62 de Luis Gómez',
    'Factura de Luis Gómez 71345678',
    'Orden de compra a Luis Gómez: 1000234567',
    'Hay 6 solicitudes abiertas en GSS',
    '| Cliente | Factura | Total |\n|---|---|---|\n| Clínica del Norte SAS | 71345678 | 5.200.000 |\n| Soluciones Andinas SAS | 71345679 | 4.100.000 |',
    '| Soluciones Andinas SAS | 5.200.000 |\n| Hospital San José | 4.100.000 |',
    '| Vendedor | Ventas |\n|---|---|\n| Luis Gómez | 45.000.000 |',
    '| Proveedor | Total |\n|---|---|\n| Luis Gómez | 4.500.000 |',
  ])('allows: %s', (text) => expect(hasPersonalData(text)).toBe(false));

  it.each([
    'paciente ', 'paciente: ', 'el paciente Pedro ', 'contrato de Pedro ', 'terminacion de contrato ', 'acoso laboral contra ', 'Luis 1.020.', 'factura de ', '1 234 ', '1020456789 ', 'Pedro Quintero ',
    '|', '| ', '| 5.200.000 ', '| Soluciones | 5.200.000 |\n', '\t\n', 'PACIENTE | ',
  ])('stays fast with 200 KB of: %j', (piece) => {
    const text = piece.repeat(Math.ceil(200_000 / piece.length));
    const start = performance.now();
    hasPersonalData(text);
    expect(performance.now() - start).toBeLessThan(2500);
  });

  it.each([
    '**Paciente:** **Pedro Quintero**',
    'Contrato de **Pedro Quintero** por $4.200.000',
    'Terminación del contrato de **Pedro Quintero**',
    'Acoso laboral contra **Pedro Quintero**',
    '**Pedro Quintero**: 1018456789',
    '| **Pedro Quintero** | 1018456789 |',
    '| Nombre | Número | Área |\n|---|---|---|\n| Pedro Quintero | 79456123 | Compras |',
    'Pedro Quintero, paciente de oncología',
    'Pedro Quintero es paciente de la clínica',
    'Evento de seguridad del paciente: Pedro Quintero sufrió una caída',
    'Pedro Quintero, identificado con 20251215',
    'Pedro Quintero 20451215',
    '| Solicitante | Préstamo |\n|---|---|\n| Pedro Quintero | 4.200.000 |',
    '| Asesor | Básico |\n|---|---|\n| Pedro Quintero | 4.200.000 |',
    '| Responsable | Documento |\n|---|---|\n| Pedro Quintero | 79456123 |',
    '| Orden | Empleado | Valor |\n|---|---|---|\n| 1 | Pedro Quintero | 4.200.000 |',
    'Paciente**Pedro Quintero**',
    'Reporte del líder de seguridad del paciente: Pedro Quintero sufrió una caída',
    'Líder de seguridad del paciente: Pedro Quintero sufrió una caída',
    'Notificación al responsable de seguridad del paciente: Pedro Quintero',
    'Líder de seguridad del paciente: Pedro Quintero\ntiene cáncer de mama',
    'Líder de seguridad del paciente: Pedro Quintero\nsufrió una caída',
    'Líder de seguridad del paciente: Pedro Quintero\n1018456789',
    'Líder de seguridad del paciente: Pedro Quintero\nidentificado con 79456123',
    'Líder de seguridad del paciente: Pedro Quintero\nes paciente de la clínica',
    'Diagnóstico de\nLíder de seguridad del paciente: Pedro Quintero',
    'Notas crédito de Pedro Quintero, identificado con 79456123',
    '| Solicitante | ID |\n|---|---|\n| Pedro Quintero | 79456123 |',
    '| Solicitante | |\n|---|---|\n| Pedro Quintero | 79456123 |',
    '| Asesor | Auxilio de transporte |\n|---|---|\n| Pedro Quintero | 4.200.000 |',
    '| Responsable | Libranza |\n|---|---|\n| Pedro Quintero | 4.200.000 |',
    '| Empleado | Valor |\n|---|---|\n| Pedro Quintero | 4.200.000 |',
  ])('closes Markdown names, identity columns and patients named first: %j', (text) => {
    expect(hasPersonalData(text)).toBe(true);
  });

  it.each([
    '| Responsable | Total |\n|---|---|\n| Luis Gómez | 4.500.000 |',
    '| Nombre del cliente | Total |\n|---|---|\n| Luis Gómez | 4.500.000 |',
    '| Top vendedores | Ventas |\n|---|---|\n| Luis Gómez | 145.000.000 |',
    '| Orden | Solicitante | Total |\n|---|---|---|\n| 308 | Luis Gómez | 4.500.000 |',
    '| Número de factura | Aprobó |\n|---|---|\n| 4500123 | Luis Gómez |',
    '| Responsable | Unidades |\n|---|---|\n| Luis Gómez | 12.000 |',
    'Líder de seguridad del paciente: Luis Gómez',
    'Informe de Luis Gómez (20261230)',
    'Nota crédito de Luis Gómez 71345678',
    'Notas crédito de Luis Gómez 71345678',
    '- **Líder de seguridad del paciente:** Luis Gómez\n- Área: Calidad',
    '| Asesor | Ventas mensuales |\n|---|---|\n| Luis Gómez | 4.500.000 |',
    '| ID | Solicitante | Total |\n|---|---|---|\n| 1 | Luis Gómez | 4.500.000 |',
    '| Socio de negocio | Total |\n|---|---|\n| Luis Gómez | 4.500.000 |',
    'Responsable: Luis Gómez, pacientes atendidos: 45',
    '| Aprobado por | Total |\n|---|---|\n| Luis Gómez | 4.500.000 |',
  ])('leaves business tables, safety roles and compact dates open: %j', (text) => {
    expect(hasPersonalData(text)).toBe(false);
  });

  it('stays fast with a very wide header over many rows', () => {
    const start = performance.now();
    hasPersonalData(`${'a|'.repeat(50_000)}\n${'|\n'.repeat(50_000)}`);
    expect(performance.now() - start).toBeLessThan(2500);
  });

  it('leaves a password to the filter that masks it in questions, answers and reports', () => {
    expect(hideSecrets('La contraseña es Verano2026*')).not.toContain('Verano2026');
  });
});
