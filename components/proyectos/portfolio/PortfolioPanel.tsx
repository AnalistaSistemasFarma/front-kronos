'use client';

import { Button, Collapse, Group, MultiSelect, SegmentedControl, Select, Text, TextInput, UnstyledButton } from '@mantine/core';
import { IconAlertTriangle, IconArrowsSort, IconChevronDown, IconCircleCheck, IconClockExclamation, IconPlayerPlay, IconX } from '@tabler/icons-react';
import type { CSSProperties, ReactNode } from 'react';
import {
  EMPTY_PORTFOLIO_FILTER,
  isClosedStatus,
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  type PortfolioFilter,
  type PortfolioKpis,
  type ProjectStatus,
} from '../../../lib/proyectos/schedule-rules';
import type { PersonaAvatarDto } from '../../../lib/proyectos/tipos';
import {
  PORTFOLIO_SORTS,
  PORTFOLIO_SORT_LABELS,
  PRIORITY_FILTER_VALUES,
  priorityFilterLabel,
  type PortfolioSort,
  type PriorityFilterValue,
} from '../../../lib/proyectos/priority-rules';
import { PriorityDot } from './PriorityParts';
import AgentAvatar from '../../chat/AgentAvatar';
import css from './portfolio.module.css';

/**
 * Projects portfolio (2026-12-10): KPI cards and filters of the main Projects panel.
 * A KPI card is also a quick filter: clicking it shows only those projects (click again to clear).
 *
 * 2026-12-11 (Nicolás: "ya se ve muy cargado" / "no me aparecen los que hemos finalizado"): the cards
 * can be collapsed to a one-line summary, the last card counts every finished project (this month's
 * count goes below), and the Abiertos / Finalizados / Todos chips scope the list and the timeline.
 */

export type KpiKey = 'inProgress' | 'delayed' | 'atRisk' | 'finished';

/** Filter that each KPI card applies (finished = every finished project, 2026-12-11). */
export function filterForKpi(key: KpiKey): PortfolioFilter {
  switch (key) {
    case 'inProgress':
      return { ...EMPTY_PORTFOLIO_FILTER, statuses: ['in_progress'] };
    case 'delayed':
      return { ...EMPTY_PORTFOLIO_FILTER, healths: ['delayed'] };
    case 'atRisk':
      return { ...EMPTY_PORTFOLIO_FILTER, healths: ['at_risk'] };
    case 'finished':
      return { ...EMPTY_PORTFOLIO_FILTER, statuses: ['finished'] };
  }
}

function sameFilter(a: PortfolioFilter, b: PortfolioFilter): boolean {
  return (
    a.companyId === b.companyId &&
    a.responsibleIds.join() === b.responsibleIds.join() &&
    a.from === b.from &&
    a.to === b.to &&
    a.statuses.join() === b.statuses.join() &&
    (a.healths ?? []).join() === (b.healths ?? []).join() &&
    (a.priorities ?? []).join() === (b.priorities ?? []).join()
  );
}

/** Which KPI card the current filter corresponds to (to highlight it), or null. */
export function activeKpi(f: PortfolioFilter): KpiKey | null {
  for (const k of ['inProgress', 'delayed', 'atRisk', 'finished'] as KpiKey[]) if (sameFilter(f, filterForKpi(k))) return k;
  return null;
}

/*
 * Status scope chips (2026-12-11): Abiertos / Finalizados / Todos. They are a shortcut over the status
 * filter, so the export (which receives the same filter) shows the same projects.
 */
export type StatusScope = 'open' | 'finished' | 'all';
export const OPEN_PROJECT_STATUSES: readonly ProjectStatus[] = PROJECT_STATUSES.filter((s) => !isClosedStatus(s));
const SCOPE_STATUSES: Record<StatusScope, readonly ProjectStatus[]> = { open: OPEN_PROJECT_STATUSES, finished: ['finished'], all: [] };
export const STATUS_SCOPE_LABELS: Record<StatusScope, string> = { open: 'Abiertos', finished: 'Finalizados', all: 'Todos' };

/** The filter with the scope applied: it sets the statuses and clears the health quick filter; the rest stays. */
export function filterForScope(f: PortfolioFilter, scope: StatusScope): PortfolioFilter {
  return { ...f, statuses: [...SCOPE_STATUSES[scope]], healths: [] };
}

/** Scope that the filter's statuses match exactly, or null (e.g. only "En pausa" chosen in the filters). */
export function scopeOf(f: PortfolioFilter): StatusScope | null {
  const key = [...f.statuses].sort().join();
  for (const k of ['all', 'open', 'finished'] as StatusScope[]) if ([...SCOPE_STATUSES[k]].sort().join() === key) return k;
  return null;
}

export function StatusScopeControl({ filter, onChange }: { filter: PortfolioFilter; onChange: (f: PortfolioFilter) => void }) {
  const scope = scopeOf(filter);
  return (
    <SegmentedControl
      size='xs'
      radius='xl'
      // No scope matches (a custom status filter): nothing is highlighted.
      value={scope ?? ''}
      onChange={(v) => onChange(filterForScope(filter, v as StatusScope))}
      data={(['open', 'finished', 'all'] as StatusScope[]).map((k) => ({ value: k, label: STATUS_SCOPE_LABELS[k] }))}
      aria-label='Mostrar proyectos abiertos, finalizados o todos'
      data-testid='portafolio-alcance'
    />
  );
}

const KPI_CARDS: { key: KpiKey; label: string; color: string; icon: ReactNode }[] = [
  { key: 'inProgress', label: 'En curso', color: 'blue', icon: <IconPlayerPlay size={18} /> },
  { key: 'delayed', label: 'Atrasados', color: 'red', icon: <IconClockExclamation size={18} /> },
  { key: 'atRisk', label: 'En riesgo', color: 'orange', icon: <IconAlertTriangle size={18} /> },
  { key: 'finished', label: 'Finalizados', color: 'green', icon: <IconCircleCheck size={18} /> },
];

/** One-line summary shown when the cards are collapsed: "35 en curso · 16 atrasados · 13 en riesgo · 18 finalizados". */
export function kpiSummary(k: PortfolioKpis): string {
  return `${k.inProgress} en curso · ${k.delayed} ${k.delayed === 1 ? 'atrasado' : 'atrasados'} · ${k.atRisk} en riesgo · ${k.finished} ${k.finished === 1 ? 'finalizado' : 'finalizados'}`;
}

export function PortfolioKpiCards({ kpis, active, onToggle }: { kpis: PortfolioKpis; active: KpiKey | null; onToggle: (k: KpiKey) => void }) {
  return (
    <div className={css.kpis} data-testid='portafolio-kpis'>
      {KPI_CARDS.map((c) => {
        const sub = c.key === 'finished' ? `${kpis.finishedThisMonth} este mes` : null;
        return (
          <UnstyledButton
            key={c.key}
            className={css.kpi}
            data-active={active === c.key ? 'true' : undefined}
            style={{ '--kpi-color': `var(--mantine-color-${c.color}-filled)`, '--kpi-light': `var(--mantine-color-${c.color}-light)` } as CSSProperties}
            onClick={() => onToggle(c.key)}
            aria-pressed={active === c.key}
            aria-label={`${c.label}: ${kpis[c.key]}${sub ? ` (${sub})` : ''}. ${active === c.key ? 'Quitar el filtro' : 'Ver solo estos proyectos'}`}
            data-testid={`portafolio-kpi-${c.key}`}
          >
            <span className={css.kpiIcon} aria-hidden>
              {c.icon}
            </span>
            <span className={css.kpiValue}>{kpis[c.key]}</span>
            <span className={css.kpiLabel}>
              {c.label}
              {sub && <span className={css.kpiSub}>{sub}</span>}
            </span>
          </UnstyledButton>
        );
      })}
    </div>
  );
}

/**
 * KPI block with its toggle (2026-12-11). Header row: a chevron button ("Indicadores" when open, the
 * one-line summary when collapsed, both tap to toggle) and, on the right, `extra` (the status scope
 * chips). The page remembers the choice (lib/proyectos/portfolio-prefs.ts).
 */
export function PortfolioKpiSection({
  kpis,
  active,
  onToggle,
  collapsed,
  onCollapsedChange,
  extra,
}: {
  kpis: PortfolioKpis;
  active: KpiKey | null;
  onToggle: (k: KpiKey) => void;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  extra?: ReactNode;
}) {
  return (
    <div className={css.kpiSection} data-testid='portafolio-indicadores'>
      <div className={css.kpiHeader}>
        <UnstyledButton
          className={css.kpiToggle}
          onClick={() => onCollapsedChange(!collapsed)}
          aria-expanded={!collapsed}
          aria-controls='portafolio-kpis-panel'
          aria-label={collapsed ? `Mostrar los indicadores: ${kpiSummary(kpis)}` : 'Ocultar los indicadores'}
          data-testid='portafolio-indicadores-toggle'
        >
          <IconChevronDown size={16} className={css.kpiChevron} data-collapsed={collapsed ? 'true' : undefined} aria-hidden />
          <span className={css.kpiToggleText}>{collapsed ? kpiSummary(kpis) : 'Indicadores'}</span>
        </UnstyledButton>
        {extra}
      </div>
      <Collapse in={!collapsed} id='portafolio-kpis-panel'>
        <PortfolioKpiCards kpis={kpis} active={active} onToggle={onToggle} />
      </Collapse>
    </div>
  );
}

export function countActiveFilters(f: PortfolioFilter): number {
  return (
    (f.statuses.length > 0 ? 1 : 0) +
    ((f.healths?.length ?? 0) > 0 ? 1 : 0) +
    (f.companyId !== null ? 1 : 0) +
    (f.responsibleIds.length > 0 ? 1 : 0) +
    (f.from || f.to ? 1 : 0) +
    ((f.priorities?.length ?? 0) > 0 ? 1 : 0)
  );
}

/** Sort selector of the portfolio (2026-12-11): priority (default), planned end, name, progress. */
export function PortfolioSortSelect({ sort, onChange }: { sort: PortfolioSort; onChange: (s: PortfolioSort) => void }) {
  return (
    <Select
      className={css.sortSelect}
      aria-label='Ordenar por'
      leftSection={<IconArrowsSort size={16} aria-hidden />}
      data={PORTFOLIO_SORTS.map((s) => ({ value: s, label: `Orden: ${PORTFOLIO_SORT_LABELS[s]}` }))}
      value={sort}
      onChange={(v) => v && onChange(v as PortfolioSort)}
      allowDeselect={false}
      comboboxProps={{ withinPortal: true }}
      data-testid='portafolio-ordenar'
    />
  );
}

export function PortfolioFilters({
  filter,
  onChange,
  companies,
  responsibles,
  sort,
  onSortChange,
}: {
  filter: PortfolioFilter;
  onChange: (f: PortfolioFilter) => void;
  companies: { value: string; label: string }[];
  /** Everyone who is responsible of some project (owner + leading roles), with their avatar. */
  responsibles: PersonaAvatarDto[];
  /** "Ordenar por" (2026-12-11). It is not a filter: "Limpiar filtros" keeps it. */
  sort?: PortfolioSort;
  onSortChange?: (s: PortfolioSort) => void;
}) {
  const n = countActiveFilters(filter);
  const byId = new Map(responsibles.map((r) => [r.id, r]));
  return (
    <div className={css.filters} data-testid='portafolio-filtros'>
      {sort && onSortChange && <PortfolioSortSelect sort={sort} onChange={onSortChange} />}
      <MultiSelect
        className={css.statusFilter}
        placeholder={(filter.priorities?.length ?? 0) ? undefined : 'Prioridad'}
        aria-label='Filtrar por prioridad'
        data={PRIORITY_FILTER_VALUES.map((v) => ({ value: v, label: priorityFilterLabel(v) }))}
        value={[...(filter.priorities ?? [])]}
        onChange={(v) => onChange({ ...filter, priorities: v as PriorityFilterValue[] })}
        renderOption={({ option }) => (
          <Group gap={8} wrap='nowrap'>
            <PriorityDot priority={option.value === 'none' ? null : (option.value as Exclude<PriorityFilterValue, 'none'>)} />
            <Text size='sm'>{option.label}</Text>
          </Group>
        )}
        clearable
        comboboxProps={{ withinPortal: true }}
        data-testid='portafolio-filtro-prioridad'
      />
      <MultiSelect
        className={css.statusFilter}
        placeholder={filter.statuses.length ? undefined : 'Estado'}
        aria-label='Filtrar por estado'
        data={PROJECT_STATUSES.map((s) => ({ value: s, label: PROJECT_STATUS_LABELS[s] }))}
        value={[...filter.statuses]}
        onChange={(v) => onChange({ ...filter, statuses: v as ProjectStatus[] })}
        clearable
        comboboxProps={{ withinPortal: true }}
        data-testid='portafolio-filtro-estado'
      />
      <Select
        className={css.filter}
        placeholder='Empresa'
        aria-label='Filtrar por empresa'
        data={companies}
        value={filter.companyId === null ? null : String(filter.companyId)}
        onChange={(v) => onChange({ ...filter, companyId: v ? Number(v) : null })}
        clearable
        searchable
        comboboxProps={{ withinPortal: true }}
        data-testid='portafolio-filtro-empresa'
      />
      <MultiSelect
        className={css.statusFilter}
        placeholder={filter.responsibleIds.length ? undefined : 'Responsable'}
        aria-label='Filtrar por responsable'
        data={responsibles.map((r) => ({ value: r.id, label: r.name }))}
        value={[...filter.responsibleIds]}
        onChange={(v) => onChange({ ...filter, responsibleIds: v })}
        renderOption={({ option }) => {
          const r = byId.get(option.value);
          return (
            <Group gap={8} wrap='nowrap' style={{ minWidth: 0 }}>
              <AgentAvatar code={option.value} displayName={option.label} avatarUrl={r?.avatarUrl ?? null} size={22} showStatus={false} withTooltip={false} />
              <Text size='sm' truncate>
                {option.label}
              </Text>
            </Group>
          );
        }}
        clearable
        searchable
        comboboxProps={{ withinPortal: true }}
        data-testid='portafolio-filtro-responsable'
      />
      <Group gap={6} wrap='nowrap' className={css.dateFilter}>
        <TextInput type='date' aria-label='Desde' value={filter.from ?? ''} onChange={(e) => onChange({ ...filter, from: e.currentTarget.value || null })} style={{ flex: 1, minWidth: 0 }} data-testid='portafolio-filtro-desde' />
        <Text size='xs' c='dimmed'>
          a
        </Text>
        <TextInput type='date' aria-label='Hasta' value={filter.to ?? ''} min={filter.from ?? undefined} onChange={(e) => onChange({ ...filter, to: e.currentTarget.value || null })} style={{ flex: 1, minWidth: 0 }} data-testid='portafolio-filtro-hasta' />
      </Group>
      {n > 0 && (
        <Button variant='subtle' color='gray' size='sm' leftSection={<IconX size={14} />} onClick={() => onChange(EMPTY_PORTFOLIO_FILTER)} data-testid='portafolio-limpiar'>
          Limpiar filtros
        </Button>
      )}
    </div>
  );
}
