import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import phrases from '../../agent-talks/__tests__/personal-data-phrases.json';
import { hasPersonalData } from '../../agent-talks/personal-data';
import { memoryProblem } from '../memory-privacy';

/** The names and the keys are invented. */
const problem = (body: string, responsible: string | null = null) => memoryProblem({ kind: 'fact', body, responsible });

describe('what never enters the memory of a project', () => {
  it.each([['La contraseña del portal es Verano2026*'], ['API_KEY=abcd1234efgh'], [`Use ghp_${'a1'.repeat(15)} para el repositorio`]])('a secret: %s', (body) => {
    expect(problem(body)).toContain('contraseña');
  });
  it('a secret in the responsible', () => expect(problem('Revisa el portal.', 'Ana, clave: Azul-2026')).toContain('contraseña'));
  it.each([['El paciente Pedro Quintero requiere letrozol', null], ['Pedro Quintero identificado con 1020456789', null], ['1020456789', 'Pedro Quintero'], ['gana 5.000.000 de salario', 'Pedro Quintero']])(
    'personal data: %s (%s)', (body, responsible) => expect(problem(body, responsible)).toContain('Ley 1581'));
  it.each([
    ['El informe de ventas se entrega el primer lunes de cada mes.', null],
    ['Revisa las cifras antes de la entrega.', 'Luis Gómez'],
    ['El proveedor entrega 1.200 unidades en 10 días.', 'Luis Gómez'],
    ['El presupuesto del proyecto es de $ 45.000.000.', 'Luis Gómez'],
    ['El indicador clave es el tiempo de entrega.', null],
    ['La contraseña del portal es [dato reservado]', null],
  ])('normal work passes: %s', (body, responsible) => expect(problem(body, responsible)).toBeNull());

  it.each(['Contraseña del portal: Verano2026*', 'Clave de acceso: perrito', 'pass: perrito', 'password Verano2026*', 'https://demo:perrito@example.com'])('a secret far from its label: %s', (body) => {
    expect(problem(body)).toContain('contraseña');
  });
  it.each([
    'Documento 1020456789', 'Documento: 1.020.456.789', 'Documento No. 71345678', 'Ahorros 12345678901', 'Cuenta de ahorros Bancolombia 123-456789-01', 'En tratamiento de quimioterapia', 'Sigue en tratamiento psicológico',
    'Tiene diabetes', 'Padece de hipertensión', 'Es diabético', '5.000.000 mensuales', 'Son 5 millones al mes', '$ 5.000.000 / mes',
  ])('a short private fact without a name: %s', (body) => {
    expect(problem(body)).toContain('Ley 1581');
    expect(problem(body, 'Pedro Quintero')).toContain('Ley 1581');
  });
  it.each([
    'El documento 4500012345 está en SAP.', 'El ahorro fue de 12.500.000 pesos.', 'El tratamiento de datos lo revisa el comité.', 'El producto está indicado para el tratamiento de diabetes.',
    'El presupuesto es de 5.000.000 mensuales.', 'Se entregan 1.200.000 unidades mensuales.', 'El sistema tiene dos ambientes.', 'El documento FR-123 se publica en enero.', 'La clave del éxito: trabajar en equipo.',
  ])('normal work near these rules passes: %s', (body) => expect(problem(body)).toBeNull());
  it('reads a long text in linear time', () => {
    for (const piece of ['documento ', 'documento : ', 'ahorros 1 ', '1.000', '1 ', 'tratamiento de la ', 'revisa la nomina ', 'la nomina de a se ', ' ']) {
      const start = performance.now();
      problem(piece.repeat(Math.ceil(5000 / piece.length)), 'Pedro Quintero');
      expect(performance.now() - start).toBeLessThan(1500);
    }
  });
  /** Who does the task is not who receives the pay. */
  it.each([
    'Las comisiones se calculan con la tabla del sistema.', 'Revisa las comisiones del trimestre.', 'La nómina se aprueba antes del cierre.', 'Liquidar la nómina y enviar el archivo.',
    'La liquidación de comisiones se valida con el reporte.', 'Aprueba los bonos del trimestre.',
  ])('a task about pay, with its responsible: %s', (body) => expect(problem(body, 'Pedro Quintero')).toBeNull());
  it.each([
    'Recibe comisiones', 'Comisión: 5.000.000', 'Comisiones altas este mes', 'Su comisión se calcula con la tabla del sistema.', 'Las comisiones se calculan al 5 % de la venta.',
    'Las comisiones se calculan al cinco por ciento.', 'Se aprobó un bono por desempeño', 'Revisa el informe. Bono pendiente.', 'Revisa la nómina y gana comisiones', 'Revisa la nómina. Fue despedido.', 'Revisa el informe. Fue despedido.',
    'Las comisiones se calculan con su sueldo', 'Revisa la nómina. Tiene cáncer.', 'Fue despedido', 'Diagnóstico: cáncer', 'Revisa la nómina. Embargo en curso.',
    'Las comisiones se calculan altas', 'Liquidar la prima por retiro', 'Aprueba la liquidación por renuncia', 'Aprueba la liquidacion por renuncia', 'Revisa la nómina atrasada', 'Aprueba la liquidación por mutuo acuerdo',
  ])('still refused beside a person: %s', (body) => expect(problem(body, 'Pedro Quintero')).toContain('Ley 1581'));
  it('a person in the body is always read complete', () => {
    expect(problem('Las comisiones de Pedro se calculan con la tabla.', 'Luis Gómez')).toContain('Ley 1581');
    expect(problem('Revisa la nómina de Pedro Quintero.', 'Luis Gómez')).toContain('Ley 1581');
  });

  it('uses the same rules as the runtime of the agents', () => {
    const rules = readFileSync(path.join(__dirname, '../../agent-talks/personal-data-rules.json'));
    expect(createHash('sha256').update(rules).digest('hex')).toBe('92e9a50ba1181987a1cbe0656b660063e43886fe485850c97748371607804266');
    expect(phrases.refuse.filter((text) => !hasPersonalData(text))).toEqual([]);
    expect(phrases.pass.filter((text) => hasPersonalData(text))).toEqual([]);
  });
});
