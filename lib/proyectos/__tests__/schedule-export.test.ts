import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { buildScheduleExportModel, parseScheduleExportRequest, scheduleFileName, type ScheduleExportModel } from '../schedule-export';
import { buildScheduleWorkbook, scheduleGanttRows, scheduleSheetRows } from '../schedule-export-xlsx';
import { columnLetter, ganttRules, ganttWeeks, lighten, MAX_GANTT_WEEKS } from '../gantt-sheet-xlsx';
import { buildPortfolioExportModel } from '../portfolio-export';
import { buildPortfolioWorkbook, portfolioGanttRows } from '../portfolio-export-xlsx';
import type { CronogramaDto, ProjectScheduleDto, ProyectoResumenDto, TareaDto } from '../tipos';

/*
 * Excel of one project's schedule and the "Cronograma" (Gantt) sheet of both exports (2026-12-10,
 * Nicolás Rivera, SynerLink prod conv 1 msg 50739). Set SCHEDULE_SAMPLE_OUT=<dir> to also write the
 * sample workbooks there.
 */
const TODAY = '2026-12-10';

function task(o: Partial<TareaDto> & { id: number; title: string; startDate: string; endDate: string }): TareaDto {
  return {
    description: null,
    responsible: null,
    status: 'pendiente',
    progress: null,
    isMilestone: false,
    origin: 'persona',
    createdBy: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedBy: null,
    updatedAt: null,
    'puedoEditar': true,
    'puedoBorrar': true,
    ...o,
  };
}

const timeline: CronogramaDto = {
  'hoy': TODAY,
  tasks: [
    task({ id: 1, title: 'Levantamiento', startDate: '2026-11-02', endDate: '2026-11-20', status: 'hecha', responsible: { id: 'u1', name: 'Ana Pérez' } }),
    task({ id: 2, title: 'Desarrollo', startDate: '2026-11-16', endDate: '2026-12-05', status: 'en_curso', progress: 60, responsible: { id: 'u2', name: 'Bruno Díaz' } }),
    task({ id: 3, title: 'Salida a producción', startDate: '2026-12-20', endDate: '2026-12-20', isMilestone: true }),
  ],
  requests: [
    {
      idLink: 1,
      idRequest: 7001,
      subject: 'Crear usuario SAP',
      processName: 'Accesos',
      estado: 'Resuelta',
      idStatus: 2,
      createdAt: '2026-11-03',
      resolvedAt: '2026-11-12',
      targetDate: '2026-11-10',
      url: '/x',
      linkedBy: null,
      actividades: [{ id: 91, task: 'Aprobar acceso', idStatus: 2, status: 'Resuelta', assignedTo: 'Carla Ruiz', startDate: '2026-11-03', endDate: '2026-11-05', resolvedAt: '2026-11-06' }],
      'puedoFijarFecha': false,
      'puedoQuitar': false,
    },
  ],
  members: [],
  capabilities: { 'crear': true, vincular: true, 'fijarFecha': true },
  proposals: [],
  avisos: [],
};

const schedule: ProjectScheduleDto = {
  startDate: '2026-11-01',
  plannedEndDate: '2026-12-31',
  actualEndDate: null,
  status: 'in_progress',
  progress: 45,
  computedProgress: 45,
  progressOverride: null,
  health: 'on_track',
  datesSuggested: false,
  today: TODAY,
};

function model(groupByResponsible = false, companyName = 'GSS'): ScheduleExportModel {
  return buildScheduleExportModel(timeline, {
    projectName: 'Migración Ñandú',
    companyName,
    schedule,
    generatedAt: new Date('2026-12-10T15:00:00.000Z'),
    viewerEmail: 'persona@gsslatam.com',
    groupByResponsible,
  });
}

describe('schedule export model', () => {
  it('parses the request without trusting it', () => {
    expect(parseScheduleExportRequest({ groupByResponsible: true })).toEqual({ groupByResponsible: true });
    expect(parseScheduleExportRequest({ groupByResponsible: 'yes' })).toEqual({ groupByResponsible: false });
    expect(parseScheduleExportRequest(null)).toEqual({ groupByResponsible: false });
  });

  it('builds the project row, tasks, requests and activities with their delays', () => {
    const m = model();
    expect(m.groups.map((g) => g.title)).toEqual(['Tareas', 'Solicitudes vinculadas']);
    const rows = scheduleSheetRows(m);
    expect(rows.map((r) => r.kind)).toEqual(['project', 'task', 'task', 'milestone', 'request', 'activity']);
    const [project, done, late, milestone, request, activity] = rows;
    expect(project).toMatchObject({ name: 'Migración Ñandú', plannedEnd: '2026-12-31', statusLabel: 'En curso', delayDays: 0, progress: 45 });
    expect(done).toMatchObject({ statusLabel: 'Hecha', progress: 100, delayDays: 0, responsible: 'Ana Pérez' });
    // Open and past its planned end: late until today, the bar runs to today.
    expect(late).toMatchObject({ statusLabel: 'Vencida', visual: 'vencida', delayDays: 5, barEnd: TODAY, progress: 60 });
    expect(milestone).toMatchObject({ start: '2026-12-20', plannedEnd: '2026-12-20', delayDays: 0 });
    // Closed two days after its target date.
    expect(request).toMatchObject({ name: '#7001 Crear usuario SAP', actualEnd: '2026-11-12', delayDays: 2, statusLabel: 'Resuelta' });
    expect(activity).toMatchObject({ responsible: 'Carla Ruiz', actualEnd: '2026-11-06', delayDays: 1 });
  });

  it('groups the tasks by responsible like the screen', () => {
    const m = model(true);
    expect(m.groups.map((g) => g.title)).toEqual(['Ana Pérez', 'Bruno Díaz', 'Sin responsable', 'Solicitudes vinculadas']);
  });

  it('uses the company brand when it has one, GSS otherwise, and an ASCII file name', () => {
    expect(model().brand.theme.key).toBe('gss');
    expect(model(false, 'ONELATAMPHARMA').brand.companyName).toBe('ONELATAMPHARMA');
    expect(scheduleFileName(model())).toBe('cronograma-migracion-nandu-2026-12-10.xlsx');
  });
});

describe('gantt sheet helpers', () => {
  it('weeks start on Monday and cover the earliest start to the latest end or today', () => {
    const weeks = ganttWeeks(scheduleGanttRows(model()), TODAY);
    expect(weeks[0]).toBe('2026-10-26');
    expect(weeks.at(-1)).toBe('2026-12-28');
    expect(weeks.every((w) => new Date(`${w}T00:00:00Z`).getUTCDay() === 1)).toBe(true);
    expect(ganttWeeks([], TODAY)).toEqual([]);
    const long = ganttWeeks([{ kind: 'item', label: 'x', responsible: '', start: '2020-01-01', plannedEnd: '2030-01-01', end: '2030-01-01', statusLabel: 'x', progress: null, delayDays: 0 }], TODAY);
    expect(long).toHaveLength(MAX_GANTT_WEEKS);
  });

  it('column letters and colors', () => {
    expect([1, 8, 9, 26, 27, 52, 168].map(columnLetter)).toEqual(['A', 'H', 'I', 'Z', 'AA', 'AZ', 'FL']);
    expect(lighten('#000000', 0.5)).toBe('#808080');
    expect(lighten('#228be6', 0)).toBe('#228be6');
  });

  it('rules: done part, bar, overrun and today, relative to the first week cell', () => {
    const rules = ganttRules({ legend: [{ label: 'En curso', color: '#228be6' }] }, 'I');
    expect(rules).toHaveLength(4);
    expect(rules[0].formula).toBe('AND($C7<>"",I$6<=MIN($D7,$E7),I$6+6>=$C7,$F7="En curso",I$6<$C7+($D7-$C7+1)*N($G7))');
    expect(rules[1].formula).toBe('AND($C7<>"",I$6<=MIN($D7,$E7),I$6+6>=$C7,$F7="En curso")');
    expect(rules[2].formula).toContain('$E7>$D7');
    expect(rules[3].formula).toBe('AND(I$6<=$B$3,I$6+6>=$B$3)');
  });
});

describe('schedule workbook', () => {
  it('Detalle: real dates, frozen header, auto filter and red delays; Cronograma: weeks with conditional fills', async () => {
    const buf = await buildScheduleWorkbook(model(), null);
    if (process.env.SCHEDULE_SAMPLE_OUT) writeFileSync(`${process.env.SCHEDULE_SAMPLE_OUT}/cronograma-ejemplo.xlsx`, buf);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Detalle', 'Cronograma']);

    const ws = wb.getWorksheet('Detalle')!;
    expect(ws.getRow(6).values).toEqual([undefined, 'Tipo', 'Tarea o fase', 'Grupo', 'Responsable', 'Inicio', 'Fin planeado', 'Fin real', 'Estado', 'Avance', 'Días de atraso']);
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 6 });
    expect(ws.autoFilter).toBeTruthy();
    expect(ws.getCell('B7').value).toBe('Migración Ñandú');
    expect(ws.getCell('E8').value).toBeInstanceOf(Date);
    expect(ws.getCell('E8').numFmt).toBe('dd/mm/yyyy');
    // Row 9 = the late task: 5 days in red.
    expect(ws.getCell('J9').value).toBe(5);
    expect(ws.getCell('J9').font?.color?.argb).toBe('FFE03131');

    const g = wb.getWorksheet('Cronograma')!;
    expect(g.getCell('B3').value).toBeInstanceOf(Date);
    expect(g.getCell('I6').value).toBeInstanceOf(Date);
    expect(g.views[0]).toMatchObject({ state: 'frozen', xSplit: 1, ySplit: 6 });
    // Group rows and items, the activity indented.
    expect(g.getCell('A7').value).toBe('Proyecto');
    expect(g.getCell('A10').value).toBe('Levantamiento');
    expect(g.getCell('A12').value).toBe('◆ Salida a producción');
    const cf = (g as unknown as { conditionalFormattings: { ref: string; rules: { formulae: string[] }[] }[] }).conditionalFormattings;
    expect(cf.length).toBeGreaterThanOrEqual(2);
    expect(cf[0].ref).toMatch(/^I7:[A-Z]+15$/);
    expect(cf[0].rules.length).toBe(7 * 2 + 2);
  });

  it('an empty schedule still exports', async () => {
    const empty = buildScheduleExportModel({ ...timeline, tasks: [], requests: [] }, { projectName: 'X', companyName: 'GSS', schedule: null, generatedAt: new Date(), viewerEmail: 'a@b.c', groupByResponsible: false });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildScheduleWorkbook(empty, null)) as unknown as ArrayBuffer);
    expect(wb.getWorksheet('Detalle')!.getCell('A7').value).toBe('El cronograma está vacío.');
    expect(wb.getWorksheet('Cronograma')!.getCell('A7').value).toBe('No hay elementos con fechas para dibujar.');
  });
});

describe('portfolio workbook: Cronograma sheet', () => {
  const p = (id: number, name: string, company: string, end: string, status: 'in_progress' | 'finished' = 'in_progress'): ProyectoResumenDto =>
    ({
      idProject: id,
      name,
      description: null,
      company: { idCompany: company === 'GSS' ? 1 : 2, companyName: company },
      profile: { key: 'x', label: 'x' },
      myRole: 'owner',
      archived: false,
      agents: [],
      memberCount: 1,
      conversationCount: 0,
      linkCount: 0,
      fileCount: 0,
      taskCount: 0,
      updatedAt: '2026-12-01T00:00:00.000Z',
      responsibles: [{ id: 'u1', name: 'Ana Pérez', avatarUrl: null }],
      schedule: { ...schedule, plannedEndDate: end, status, actualEndDate: status === 'finished' ? '2026-11-30' : null, health: end < TODAY && status !== 'finished' ? 'delayed' : status === 'finished' ? 'closed' : 'on_track' },
    }) as ProyectoResumenDto;

  it('one group per company and one bar per project, the late one to today', async () => {
    const m = buildPortfolioExportModel([p(1, 'Alfa', 'GSS', '2026-12-01'), p(2, 'Beta', 'GSS', '2026-12-31', 'finished'), p(3, 'Gamma', 'ONELATAMPHARMA', '2027-01-15')], {
      today: TODAY,
      generatedAt: new Date(),
      viewerEmail: 'a@b.c',
      filtersText: 'Sin filtros',
      companyFilterName: null,
    });
    const rows = portfolioGanttRows(m);
    expect(rows.filter((r) => r.kind === 'group').map((r) => r.label)).toEqual(['GSS · 2', 'ONELATAMPHARMA · 1']);
    const alfa = rows.find((r) => r.kind === 'item' && r.label === 'Alfa');
    expect(alfa).toMatchObject({ end: TODAY, statusLabel: 'Atrasado', delayDays: 9 });
    expect(rows.find((r) => r.kind === 'item' && r.label === 'Beta')).toMatchObject({ end: '2026-11-30', statusLabel: 'Finalizado' });

    const buf = await buildPortfolioWorkbook(m, null);
    if (process.env.SCHEDULE_SAMPLE_OUT) writeFileSync(`${process.env.SCHEDULE_SAMPLE_OUT}/portafolio-ejemplo.xlsx`, buf);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Portafolio', 'Cronograma']);
    expect(wb.getWorksheet('Cronograma')!.getCell('A6').value).toBe('Proyecto');
  });
});
