import { describe, expect, it } from 'vitest';
import { buildRequestFlow, stepPeople, stepPeopleShort, type FlowTaskInstance, type FlowTemplateTask } from '../flowProgress';

const tpl = (id: number, task: string, order: number, seq = true): FlowTemplateTask => ({
  id,
  task,
  displayOrder: order,
  isSequential: seq,
});
const inst = (idTask: number, task: string, order: number, idStatus: number, assigned = 'Ana'): FlowTaskInstance => ({
  idTask,
  task,
  displayOrder: order,
  idStatus,
  assigned,
});

const template = [tpl(10, 'Radicar', 1), tpl(11, 'Revisión jurídica', 2), tpl(12, 'Pago', 3)];

describe('flujo de la solicitud', () => {
  it('cuenta también las tareas que aún no se crean (secuenciales)', () => {
    const flow = buildRequestFlow(template, [inst(10, 'Radicar', 1, 2), inst(11, 'Revisión jurídica', 2, 4, 'Nicolás')]);
    expect(flow.steps.map((s) => s.status)).toEqual(['done', 'current', 'pending']);
    expect(flow).toMatchObject({ total: 3, done: 1, percent: 33, currentIndex: 2, currentName: 'Revisión jurídica' });
    expect(flow.steps[1]!.assignees).toEqual(['Nicolás']);
  });

  it('terminado: sin paso actual y 100 %', () => {
    const flow = buildRequestFlow(template, [
      inst(10, 'Radicar', 1, 2),
      inst(11, 'Revisión jurídica', 2, 2),
      inst(12, 'Pago', 3, 2),
    ]);
    expect(flow).toMatchObject({ done: 3, total: 3, percent: 100, currentIndex: null, currentName: null });
  });

  it('una tarea con varias personas sigue abierta hasta que todas resuelvan', () => {
    const flow = buildRequestFlow(template, [
      inst(10, 'Radicar', 1, 2, 'Ana'),
      inst(10, 'Radicar', 1, 4, 'Luis'),
    ]);
    expect(flow.steps[0]).toMatchObject({ status: 'current', doneCount: 1, totalCount: 2 });
  });

  it('las canceladas no cuentan en el avance; las creadas fuera de la plantilla salen en su orden', () => {
    const flow = buildRequestFlow(template, [
      inst(10, 'Radicar', 1, 3),
      inst(99, 'Ajuste extra', 2, 4),
    ]);
    expect(flow.steps.map((s) => s.name)).toEqual(['Radicar', 'Revisión jurídica', 'Ajuste extra', 'Pago']);
    expect(flow.steps[0]!.status).toBe('cancelled');
    expect(flow).toMatchObject({ total: 3, done: 0, currentIndex: 2, currentName: 'Ajuste extra' });
  });

  it('sin plantilla ni tareas: vacío', () => {
    expect(buildRequestFlow([], [])).toMatchObject({ steps: [], total: 0, percent: 0, currentIndex: null });
  });
});

describe('valor de las Tareas SAP en la barra', () => {
  it('muestra el resultado de la Tarea SAP resuelta, sin el prefijo', () => {
    const flow = buildRequestFlow(
      [{ id: 1, task: 'Evaluar reglas de venta (cupo)', displayOrder: 0, isSequential: true }, { id: 2, task: 'Autorizar', displayOrder: 1, isSequential: true }],
      [
        { idTask: 1, task: 'Evaluar reglas de venta (cupo)', displayOrder: 0, idStatus: 2, assigned: null, sapDetail: 'Ejecutada en SAP · Excede el cupo: cupo 297.930.377 de 288.000.000' },
        { idTask: 2, task: 'Autorizar', displayOrder: 1, idStatus: 4, assigned: 'Ana', sapDetail: null },
      ]
    );
    expect(flow.steps[0].detail).toBe('Excede el cupo: cupo 297.930.377 de 288.000.000');
    expect(flow.steps[1].detail).toBeNull();
  });
});

describe('flow progress · started step (2026-12-09)', () => {
  const template: FlowTemplateTask[] = [
    { id: 1, task: 'Análisis de causa raíz', displayOrder: 1, isSequential: true },
    { id: 2, task: 'Aprobación', displayOrder: 2, isSequential: true },
  ];
  const instance = (idStatus: number): FlowTaskInstance => ({ idTask: 1, task: 'Análisis de causa raíz', displayOrder: 1, idStatus, assigned: 'Cristian Baldion' });

  it('a created task not started yet is the current step, not started', () => {
    const flow = buildRequestFlow(template, [instance(4)]);
    expect(flow.steps[0]).toMatchObject({ status: 'current', started: false });
    expect(flow.currentStarted).toBe(false);
  });

  it('a task in progress marks the current step as started', () => {
    const flow = buildRequestFlow(template, [instance(1)]);
    expect(flow.steps[0]).toMatchObject({ status: 'current', started: true });
    expect(flow.currentStarted).toBe(true);
  });
});

describe('who has a step', () => {
  const authorization = (authorizers: string[] | null, assigned: string | null = null) =>
    buildRequestFlow(template, [{ idTask: 10, task: 'Radicar', displayOrder: 1, idStatus: 4, assigned, authorizers }]).steps[0]!;
  it('names who may decide an authorization of a group', () => {
    expect(stepPeople(authorization(['Ana']))).toBe('Autoriza Ana');
    expect(stepPeople(authorization(['Ana', 'Luis', 'Marta']))).toBe('Puede autorizar Ana, Luis o Marta');
    expect([['Ana'], ['Ana', 'Luis'], ['Ana', 'Luis', 'Marta']].map((p) => stepPeopleShort(authorization(p)))).toEqual(['Autoriza Ana', 'Autoriza Ana o Luis', 'Autoriza Ana o 2 más']);
  });
  it('warns when nobody can decide it', () => {
    expect(stepPeople(authorization([]))).toContain('Nadie puede autorizarla');
    expect(stepPeopleShort(authorization([]))).toBe('');
  });
  it('keeps the assignee when there is one, and the usual texts for other tasks', () => {
    expect(stepPeople(authorization(null, 'Marta'))).toBe('Marta');
    expect(stepPeople(authorization(null))).toBe('Sin responsable');
    expect(buildRequestFlow(template, []).steps.map(stepPeople)).toEqual(Array(3).fill('Se asigna cuando termine el paso anterior'));
  });
});
