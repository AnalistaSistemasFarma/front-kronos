'use client';

import { Button, Drawer, MultiSelect, Select, TextInput, UnstyledButton } from '@mantine/core';
import {
  EMPTY_PORTFOLIO_FILTER,
  PROJECT_HEALTH_LABELS,
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  type PortfolioFilter,
  type ProjectHealth,
} from '../../../lib/proyectos/schedule-rules';
import { PORTFOLIO_SORT_LABELS, PRIORITY_FILTER_VALUES, priorityFilterLabel, type PortfolioSort } from '../../../lib/proyectos/priority-rules';
import type { PersonaAvatarDto } from '../../../lib/proyectos/tipos';
import css from './projectsPhone.module.css';

const SORTS: PortfolioSort[] = ['end', 'priority', 'name', 'progress'];
const HEALTHS: ProjectHealth[] = ['on_track', 'at_risk', 'delayed'];

function Choices<V extends string>({ title, options, isOn, onPick }: { title: string; options: readonly { value: V; label: string }[]; isOn: (value: V) => boolean; onPick: (value: V) => void }) {
  return (
    <div role='group' aria-label={title}>
      <h3 className={css.sheetTitle}>{title}</h3>
      <div className={css.choices}>
        {options.map((o) => (
          <UnstyledButton key={o.value} className={css.choice} aria-pressed={isOn(o.value)} onClick={() => onPick(o.value)}>
            {o.label}
          </UnstyledButton>
        ))}
      </div>
    </div>
  );
}

function toggled<V>(list: readonly V[] | undefined, value: V): V[] {
  const current = list ?? [];
  return current.includes(value) ? current.filter((x) => x !== value) : [...current, value];
}

/** «Filtrar y ordenar» of the phone panel (2026-12-25). It applies at once, like the desktop filters. */
export default function ProjectsFilterSheet({
  opened,
  onClose,
  filter,
  onChange,
  sort,
  onSortChange,
  companies,
  responsibles,
  matches,
}: {
  opened: boolean;
  onClose: () => void;
  filter: PortfolioFilter;
  onChange: (f: PortfolioFilter) => void;
  sort: PortfolioSort;
  onSortChange: (s: PortfolioSort) => void;
  companies: { value: string; label: string }[];
  responsibles: PersonaAvatarDto[];
  matches: number;
}) {
  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position='bottom'
      size='auto'
      title='Filtrar y ordenar'
      closeButtonProps={{ 'aria-label': 'Cerrar', size: 44 }}
      classNames={{ content: css.sheet, header: css.sheetHeader, title: css.sheetHeading, body: css.sheetBody }}
    >
      <div className={css.sheetFields} data-testid='portafolio-filtros'>
        <Choices title='Ordenar por' options={SORTS.map((value) => ({ value, label: PORTFOLIO_SORT_LABELS[value] }))} isOn={(v) => v === sort} onPick={onSortChange} />
        <Choices
          title='Prioridad'
          options={PRIORITY_FILTER_VALUES.map((value) => ({ value, label: priorityFilterLabel(value) }))}
          isOn={(v) => filter.priorities?.includes(v) ?? false}
          onPick={(v) => onChange({ ...filter, priorities: toggled(filter.priorities, v) })}
        />
        <Choices
          title='Avance frente al plan'
          options={HEALTHS.map((value) => ({ value, label: PROJECT_HEALTH_LABELS[value] }))}
          isOn={(v) => filter.healths?.includes(v) ?? false}
          onPick={(v) => onChange({ ...filter, healths: toggled(filter.healths, v) })}
        />
        <Choices
          title='Estado'
          options={PROJECT_STATUSES.map((value) => ({ value, label: PROJECT_STATUS_LABELS[value] }))}
          isOn={(v) => filter.statuses.includes(v)}
          onPick={(v) => onChange({ ...filter, statuses: toggled(filter.statuses, v) })}
        />
        <Select
          label='Empresa'
          placeholder='Todas'
          data={companies}
          value={filter.companyId === null ? null : String(filter.companyId)}
          onChange={(v) => onChange({ ...filter, companyId: v ? Number(v) : null })}
          clearable
          size='md'
          data-testid='portafolio-filtro-empresa'
        />
        <MultiSelect
          label='Responsable'
          placeholder={filter.responsibleIds.length > 0 ? undefined : 'Todos'}
          data={responsibles.map((r) => ({ value: r.id, label: r.name }))}
          value={[...filter.responsibleIds]}
          onChange={(v) => onChange({ ...filter, responsibleIds: v })}
          clearable
          size='md'
          data-testid='portafolio-filtro-responsable'
        />
        <div className={css.dates}>
          <TextInput type='date' label='Desde' size='md' value={filter.from ?? ''} onChange={(e) => onChange({ ...filter, from: e.currentTarget.value || null })} data-testid='portafolio-filtro-desde' />
          <TextInput type='date' label='Hasta' size='md' value={filter.to ?? ''} min={filter.from ?? undefined} onChange={(e) => onChange({ ...filter, to: e.currentTarget.value || null })} data-testid='portafolio-filtro-hasta' />
        </div>
      </div>
      <div className={css.sheetFooter}>
        <Button variant='default' size='md' radius={12} onClick={() => onChange(EMPTY_PORTFOLIO_FILTER)} data-testid='portafolio-limpiar'>
          Limpiar
        </Button>
        <UnstyledButton className={css.primary} onClick={onClose}>
          {matches === 0 ? 'Ningún proyecto coincide' : matches === 1 ? 'Ver 1 proyecto' : `Ver ${matches} proyectos`}
        </UnstyledButton>
      </div>
    </Drawer>
  );
}
