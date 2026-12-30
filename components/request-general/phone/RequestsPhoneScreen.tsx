'use client';

import { useState, type ReactNode } from 'react';
import { Button, Menu, Select, TextInput, UnstyledButton } from '@mantine/core';
import { IconChartDonut, IconFileSpreadsheet, IconFilter, IconShoppingCart } from '@tabler/icons-react';
import PhoneScreenHeader from '../../ui/phone/PhoneScreenHeader';
import PhoneChoices from '../../ui/phone/PhoneChoices';
import PhoneSheet from '../../ui/phone/PhoneSheet';
import shared from '../../ui/phone/phoneScreen.module.css';
import AutoRefreshNote from '../../ui/AutoRefreshNote';
import type { RequestFlow } from '../../../lib/requests-general/flowProgress';
import type { ListFilters, ListOptions, StatusCounts, StatusGroup } from '../../../lib/requests-general/listFilters';
import { phoneFilterCount, withPhoneState, type PhoneRequest } from '../../../lib/requests-general/phoneList';
import RequestsPhoneList from './RequestsPhoneList';
import css from './requestsPhone.module.css';

const STATES: { value: StatusGroup; label: string }[] = [
  { value: 'all', label: 'Todas' },
  { value: 'pending', label: 'Abiertas' },
  { value: 'returned', label: 'Devueltas' },
  { value: 'done', label: 'Resueltas' },
  { value: 'cancelled', label: 'Canceladas' },
];

/** «Mis solicitudes» on phones (2026-12-26): one list with what waits for the person first. */
export default function RequestsPhoneScreen<T extends PhoneRequest>({
  requests,
  total,
  flows,
  loadError,
  onRetry,
  notice,
  search,
  onSearch,
  filters,
  onFilters,
  onClear,
  options,
  counts,
  progress,
  exporting,
  onExport,
  onPreviousPurchases,
  onCreate,
  companyColors,
  hrefOf,
  onOpen,
  refreshing,
  lastUpdated,
  taskProgress,
}: {
  requests: T[];
  /** Requests of the person, without filters. */
  total: number;
  flows: Record<number, RequestFlow>;
  loadError: string | null;
  onRetry: () => void;
  notice?: ReactNode;
  search: string;
  onSearch: (value: string) => void;
  filters: ListFilters;
  onFilters: (filters: ListFilters) => void;
  /** Clears the filters and the search. */
  onClear: () => void;
  options: ListOptions;
  counts: StatusCounts;
  progress: { done: number; total: number; percent: number };
  exporting: boolean;
  onExport: () => void;
  onPreviousPurchases: () => void;
  onCreate: () => void;
  companyColors: boolean;
  hrefOf: (request: T) => string;
  onOpen: (request: T, inOrder: T[]) => void;
  refreshing: boolean;
  lastUpdated: Date | null;
  /** Progress of the tasks of a request without a flow; its bar is shown in the row. */
  taskProgress?: (request: T) => { done: number; total: number; percent: number } | null;
}) {
  const [sheet, setSheet] = useState<'filters' | 'summary' | null>(null);
  const close = () => setSheet(null);
  const activeFilters = phoneFilterCount(filters);
  const set = <K extends keyof ListFilters>(key: K, value: ListFilters[K]) => onFilters({ ...filters, [key]: value });
  const searching = search.trim() !== '';

  return (
    <div className={css.screen}>
      <PhoneScreenHeader
        title='Solicitudes'
        search={search}
        onSearch={onSearch}
        searchPlaceholder='Asunto, número o persona'
        searchLabel='Buscar solicitudes por número, asunto, empresa, categoría, proceso, estado o persona'
        activeFilters={activeFilters}
        onClearFilters={onClear}
        busy={exporting}
        testId='requests'
        create={{ label: 'Nueva solicitud', onClick: onCreate, testId: 'requests-new' }}
        options={
          <>
            <Menu.Item leftSection={<IconFilter size={20} aria-hidden />} onClick={() => setSheet('filters')}>
              Filtrar
            </Menu.Item>
            <Menu.Item leftSection={<IconChartDonut size={20} aria-hidden />} onClick={() => setSheet('summary')}>
              Ver resumen
            </Menu.Item>
            <Menu.Item leftSection={<IconFileSpreadsheet size={20} aria-hidden />} disabled={exporting} onClick={onExport}>
              Descargar en Excel
            </Menu.Item>
            <Menu.Divider />
            <Menu.Item leftSection={<IconShoppingCart size={20} aria-hidden />} onClick={onPreviousPurchases}>
              Compras anteriores
            </Menu.Item>
          </>
        }
      />

      {notice && <div className={css.notice}>{notice}</div>}
      {loadError && (
        <div className={shared.note} role='alert'>
          {loadError}{' '}
          <UnstyledButton className={shared.textButton} onClick={onRetry}>
            Reintentar
          </UnstyledButton>
        </div>
      )}

      <RequestsPhoneList requests={requests} flows={flows} searching={searching} filtering={activeFilters > 0} companyColors={companyColors} hrefOf={hrefOf} onOpen={onOpen} taskProgress={taskProgress} />

      {requests.length === 0 && !loadError && (
        <div className={shared.empty}>
          <p>{total > 0 ? 'Ninguna solicitud coincide' : 'Aún no tiene solicitudes'}</p>
          <UnstyledButton className={shared.textButton} onClick={total > 0 ? onClear : onCreate}>
            {total > 0 ? 'Limpiar búsqueda y filtros' : 'Crear la primera'}
          </UnstyledButton>
        </div>
      )}
      <div className={css.updated}>
        <AutoRefreshNote refreshing={refreshing} lastUpdated={lastUpdated} />
      </div>

      <PhoneSheet opened={sheet === 'filters'} onClose={close} title='Filtrar'>
        <div className={shared.sheetFields}>
          <PhoneChoices title='Estado' options={STATES} isOn={(v) => v === filters.status} onPick={(v) => onFilters(withPhoneState(filters, v))} />
          <Select label='Proceso' placeholder='Todos' clearable searchable size='md' data={options.processes} value={filters.process || null} onChange={(v) => set('process', v ?? '')} nothingFoundMessage='Sin coincidencias' />
          <Select label='Empresa' placeholder='Todas' clearable searchable size='md' data={options.companies} value={filters.company || null} onChange={(v) => set('company', v ?? '')} nothingFoundMessage='Sin coincidencias' />
          <Select label='Persona asignada' placeholder='Todas' clearable searchable size='md' data={options.people} value={filters.person || null} onChange={(v) => set('person', v ?? '')} nothingFoundMessage='Sin coincidencias' />
          <div className={shared.dates}>
            <TextInput type='date' label='Desde' size='md' value={filters.date_from} onChange={(e) => set('date_from', e.currentTarget.value)} />
            <TextInput type='date' label='Hasta' size='md' value={filters.date_to} onChange={(e) => set('date_to', e.currentTarget.value)} />
          </div>
        </div>
        <div className={shared.sheetFooter}>
          <Button variant='default' size='md' radius={12} onClick={onClear}>
            Limpiar
          </Button>
          <UnstyledButton className={shared.primary} onClick={close}>
            {requests.length === 0 ? 'Ninguna coincide' : requests.length === 1 ? 'Ver 1 solicitud' : `Ver ${requests.length} solicitudes`}
          </UnstyledButton>
        </div>
      </PhoneSheet>

      <PhoneSheet opened={sheet === 'summary'} onClose={close} title='Resumen'>
        <div className={css.summary}>
          {STATES.map((state) => (
            <UnstyledButton
              key={state.value}
              className={css.summaryRow}
              onClick={() => {
                onFilters(withPhoneState(filters, state.value));
                close();
              }}
            >
              <span>{state.label}</span>
              <b>{counts[state.value]}</b>
            </UnstyledButton>
          ))}
          <div className={css.summaryRow}>
            <span>Tareas resueltas</span>
            <b>
              {progress.done} de {progress.total}
            </b>
          </div>
        </div>
      </PhoneSheet>
    </div>
  );
}
