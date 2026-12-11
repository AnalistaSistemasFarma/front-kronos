import { describe, expect, it } from 'vitest';
import { buildProjectPreview, membersSummaryOf, relativeActivity, PREVIEW_DESCRIPTION_MAX } from '../portfolio-preview';
import type { ProyectoResumenDto } from '../tipos';

const now = new Date('2026-12-11T15:20:00Z');

function project(over: Partial<ProyectoResumenDto> = {}): ProyectoResumenDto {
  return {
    idProject: 19,
    name: 'SynerLink — Proyectos',
    description: '**Portafolio** de proyectos con línea de tiempo.',
    company: { idCompany: 3, companyName: 'GSS' },
    profile: { key: 'sin-conectores', label: 'Sin conectores' },
    myRole: 'editor',
    archived: false,
    agents: [{ idAgent: 7, code: 'orus', displayName: 'Orus', handle: null, avatarUrl: null, avatarVersion: null }],
    memberCount: 6,
    conversationCount: 3,
    linkCount: 5,
    fileCount: 0,
    taskCount: 10,
    updatedAt: '2026-12-10T12:00:00Z',
    schedule: {
      startDate: '2026-11-01',
      plannedEndDate: '2027-01-31',
      actualEndDate: null,
      status: 'in_progress',
      progress: 42,
      computedProgress: 42,
      progressOverride: null,
      health: 'at_risk',
      datesSuggested: false,
      today: '2026-12-11',
    },
    owner: { id: 'u-nico', name: 'Nicolás Rivera' },
    responsibles: [{ id: 'u-nico', name: 'Nicolás Rivera', avatarUrl: '/a.png' }],
    members: [
      { id: 'u-nico', name: 'Nicolás Rivera', avatarUrl: '/a.png' },
      { id: 'u-ana', name: 'Ana Lucía Pérez', avatarUrl: null },
      { id: 'u-jorge', name: 'Jorge Alba', avatarUrl: null },
    ],
    openTaskCount: 4,
    requestCount: 3,
    emailCount: 2,
    lastActivityAt: '2026-12-11T12:20:00Z',
    ...over,
  };
}

describe('buildProjectPreview', () => {
  it('builds the ordered sections from the list data', () => {
    const p = buildProjectPreview(project(), now);
    expect(p.name).toBe('SynerLink — Proyectos');
    expect(p.company).toBe('GSS');
    expect(p.status).toEqual({ value: 'in_progress', label: 'En curso' });
    expect(p.health).toEqual({ value: 'at_risk', label: 'En riesgo' });
    expect(p.dates).toEqual({ start: '1 nov.', plannedEnd: '31 ene. 2027', actualEnd: null, suggested: false });
    expect(p.progress).toBe(42);
    expect(p.responsibles.map((r) => r.id)).toEqual(['u-nico']);
    // Responsibles are not repeated among the members; the rest of memberCount is "más".
    expect(p.members.map((m) => m.id)).toEqual(['u-ana', 'u-jorge']);
    expect(p.moreMembers).toBe(3);
    expect(p.membersSummary).toBe('Ana, Jorge y 3 más');
    expect(p.agents.map((a) => a.displayName)).toEqual(['Orus']);
    expect(p.description).toBe('Portafolio de proyectos con línea de tiempo.');
    expect(p.counts.map((c) => `${c.value} ${c.label}`)).toEqual(['4 tareas abiertas', '3 solicitudes vinculadas', '2 correos vinculados', '3 conversaciones']);
    expect(p.lastActivity).toBe('hace 3 h');
  });

  it('closed project: status, real end, no health', () => {
    const base = project();
    const p = buildProjectPreview(
      project({ schedule: { ...base.schedule!, status: 'finished', health: 'closed', progress: 100, actualEndDate: '2026-12-05' } }),
      now
    );
    expect(p.status?.label).toBe('Finalizado');
    expect(p.health).toBeNull();
    expect(p.dates?.actualEnd).toBe('5 dic.');
  });

  it('older response without the preview fields: still a usable card', () => {
    const p = buildProjectPreview(
      project({ members: undefined, openTaskCount: undefined, requestCount: undefined, emailCount: undefined, lastActivityAt: undefined, responsibles: undefined, schedule: undefined, description: null }),
      now
    );
    expect(p.status).toBeNull();
    expect(p.dates).toBeNull();
    expect(p.responsibles.map((r) => r.id)).toEqual(['u-nico']);
    expect(p.members).toEqual([]);
    expect(p.moreMembers).toBe(5);
    expect(p.description).toBeNull();
    expect(p.counts.map((c) => c.key)).toEqual(['conversations']);
    expect(p.lastActivity).toBe('ayer');
  });

  it('long description is cut on a word with an ellipsis', () => {
    const p = buildProjectPreview(project({ description: 'palabra '.repeat(80) }), now);
    expect(p.description!.length).toBeLessThanOrEqual(PREVIEW_DESCRIPTION_MAX + 1);
    expect(p.description!.endsWith('…')).toBe(true);
  });
});

describe('preview helpers', () => {
  it('relativeActivity', () => {
    expect(relativeActivity('2026-12-11T15:19:40Z', now)).toBe('hace un momento');
    expect(relativeActivity('2026-12-11T15:00:00Z', now)).toBe('hace 20 min');
    expect(relativeActivity('2026-12-08T15:00:00Z', now)).toBe('hace 3 días');
    expect(relativeActivity('2026-10-02T15:00:00Z', now)).toBe('2 oct.');
    expect(relativeActivity('2025-10-02T15:00:00Z', now)).toBe('2 oct. 2025');
    expect(relativeActivity('nope', now)).toBeNull();
    expect(relativeActivity(null, now)).toBeNull();
  });

  it('membersSummaryOf', () => {
    expect(membersSummaryOf([], 0)).toBe('');
    expect(membersSummaryOf([], 2)).toBe('2 miembros');
    expect(membersSummaryOf([{ id: 'a', name: 'Ana Pérez', avatarUrl: null }], 0)).toBe('Ana');
  });
});
