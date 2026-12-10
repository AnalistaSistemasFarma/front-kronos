'use client';

import { Button, Group, MultiSelect, Select, Text, TextInput, UnstyledButton } from '@mantine/core';
import { IconAlertTriangle, IconCircleCheck, IconClockExclamation, IconPlayerPlay, IconX } from '@tabler/icons-react';
import type { CSSProperties, ReactNode } from 'react';
import {
  EMPTY_PORTFOLIO_FILTER,
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  type PortfolioFilter,
  type PortfolioKpis,
  type ProjectStatus,
} from '../../../lib/proyectos/schedule-rules';
import type { PersonaAvatarDto } from '../../../lib/proyectos/tipos';
import AgentAvatar from '../../chat/AgentAvatar';
import css from './portfolio.module.css';

/**
 * Projects portfolio (2026-12-10): KPI cards and filters of the main Projects panel.
 * A KPI card is also a quick filter: clicking it shows only those projects (click again to clear).
 */

export type KpiKey = 'inProgress' | 'delayed' | 'atRisk' | 'finishedThisMonth';

/** Filter that each KPI card applies (finished this month = status finished + the month range). */
export function filterForKpi(key: KpiKey, today: string): PortfolioFilter {
  switch (key) {
    case 'inProgress':
      return { ...EMPTY_PORTFOLIO_FILTER, statuses: ['in_progress'] };
    case 'delayed':
      return { ...EMPTY_PORTFOLIO_FILTER, healths: ['delayed'] };
    case 'atRisk':
      return { ...EMPTY_PORTFOLIO_FILTER, healths: ['at_risk'] };
    case 'finishedThisMonth': {
      const month = today.slice(0, 7);
      const [y, m] = month.split('-').map(Number);
      const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      return { ...EMPTY_PORTFOLIO_FILTER, statuses: ['finished'], from: `${month}-01`, to: last };
    }
  }
}

/** Which KPI card the current filter corresponds to (to highlight it), or null. */
export function activeKpi(f: PortfolioFilter, today: string): KpiKey | null {
  const same = (a: PortfolioFilter, b: PortfolioFilter) =>
    a.companyId === b.companyId &&
    a.responsibleIds.join() === b.responsibleIds.join() &&
    a.from === b.from &&
    a.to === b.to &&
    a.statuses.join() === b.statuses.join() &&
    (a.healths ?? []).join() === (b.healths ?? []).join();
  for (const k of ['inProgress', 'delayed', 'atRisk', 'finishedThisMonth'] as KpiKey[]) if (same(f, filterForKpi(k, today))) return k;
  return null;
}

const KPI_CARDS: { key: KpiKey; label: string; color: string; icon: ReactNode }[] = [
  { key: 'inProgress', label: 'En curso', color: 'blue', icon: <IconPlayerPlay size={18} /> },
  { key: 'delayed', label: 'Atrasados', color: 'red', icon: <IconClockExclamation size={18} /> },
  { key: 'atRisk', label: 'En riesgo', color: 'orange', icon: <IconAlertTriangle size={18} /> },
  { key: 'finishedThisMonth', label: 'Finalizados este mes', color: 'green', icon: <IconCircleCheck size={18} /> },
];

export function PortfolioKpiCards({ kpis, active, onToggle }: { kpis: PortfolioKpis; active: KpiKey | null; onToggle: (k: KpiKey) => void }) {
  return (
    <div className={css.kpis} data-testid='portafolio-kpis'>
      {KPI_CARDS.map((c) => (
        <UnstyledButton
          key={c.key}
          className={css.kpi}
          data-active={active === c.key ? 'true' : undefined}
          style={{ '--kpi-color': `var(--mantine-color-${c.color}-filled)`, '--kpi-light': `var(--mantine-color-${c.color}-light)` } as CSSProperties}
          onClick={() => onToggle(c.key)}
          aria-pressed={active === c.key}
          aria-label={`${c.label}: ${kpis[c.key]}. ${active === c.key ? 'Quitar el filtro' : 'Ver solo estos proyectos'}`}
          data-testid={`portafolio-kpi-${c.key}`}
        >
          <span className={css.kpiIcon} aria-hidden>
            {c.icon}
          </span>
          <span className={css.kpiValue}>{kpis[c.key]}</span>
          <span className={css.kpiLabel}>{c.label}</span>
        </UnstyledButton>
      ))}
    </div>
  );
}

export function countActiveFilters(f: PortfolioFilter): number {
  return (f.statuses.length > 0 ? 1 : 0) + ((f.healths?.length ?? 0) > 0 ? 1 : 0) + (f.companyId !== null ? 1 : 0) + (f.responsibleIds.length > 0 ? 1 : 0) + (f.from || f.to ? 1 : 0);
}

export function PortfolioFilters({
  filter,
  onChange,
  companies,
  responsibles,
}: {
  filter: PortfolioFilter;
  onChange: (f: PortfolioFilter) => void;
  companies: { value: string; label: string }[];
  /** Everyone who is responsible of some project (owner + leading roles), with their avatar. */
  responsibles: PersonaAvatarDto[];
}) {
  const n = countActiveFilters(filter);
  const byId = new Map(responsibles.map((r) => [r.id, r]));
  return (
    <div className={css.filters} data-testid='portafolio-filtros'>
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
