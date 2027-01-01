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

  it('uses the same rules as the runtime of the agents', () => {
    const rules = readFileSync(path.join(__dirname, '../../agent-talks/personal-data-rules.json'));
    expect(createHash('sha256').update(rules).digest('hex')).toBe('92e9a50ba1181987a1cbe0656b660063e43886fe485850c97748371607804266');
    expect(phrases.refuse.filter((text) => !hasPersonalData(text))).toEqual([]);
    expect(phrases.pass.filter((text) => hasPersonalData(text))).toEqual([]);
  });
});
