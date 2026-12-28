'use client';

import { Menu } from '@mantine/core';
import {
  IconBrandGithub,
  IconChecks,
  IconFileSpreadsheet,
  IconFileTypePdf,
  IconFilter,
  IconList,
  IconSettings,
  IconTimeline,
} from '@tabler/icons-react';
import type { ExportFormat } from '../portfolio/PortfolioExportMenu';
import PhoneScreenHeader from '../../ui/phone/PhoneScreenHeader';

/** Top of the Projects panel on phones (2026-12-25): its tools, in the shared header. */
export default function ProjectsPhoneHeader({
  search,
  onSearch,
  activeFilters,
  onClearFilters,
  onOpenFilters,
  view,
  onViewChange,
  exporting,
  onExport,
  hasPortfolio,
  onRepositories,
  onSettings,
  onMarkAllRead,
  canCreate,
  onCreate,
}: {
  search: string;
  onSearch: (value: string) => void;
  activeFilters: number;
  onClearFilters: () => void;
  onOpenFilters: () => void;
  view: 'cards' | 'timeline';
  onViewChange: (view: 'cards' | 'timeline') => void;
  exporting: boolean;
  onExport: (format: ExportFormat) => void;
  /** Some project has a schedule: filters, timeline and export make sense. */
  hasPortfolio: boolean;
  /** Undefined when the person may not use the tool. */
  onRepositories?: () => void;
  onSettings?: () => void;
  /** Undefined when there is nothing unread. */
  onMarkAllRead?: () => void;
  canCreate: boolean;
  onCreate: () => void;
}) {
  const hasOptions = hasPortfolio || onRepositories !== undefined || onSettings !== undefined || onMarkAllRead !== undefined;

  return (
    <PhoneScreenHeader
      title='Proyectos'
      titleTestId='proyectos-titulo'
      search={search}
      onSearch={onSearch}
      searchPlaceholder='Buscar proyecto'
      searchLabel='Buscar proyectos por nombre, empresa o asistente'
      activeFilters={activeFilters}
      onClearFilters={onClearFilters}
      busy={exporting}
      testId='projects'
      create={canCreate ? { label: 'Nuevo proyecto', onClick: onCreate, testId: 'proyectos-nuevo' } : undefined}
      options={
        hasOptions && (
          <>
          {onMarkAllRead && (
            <Menu.Item leftSection={<IconChecks size={20} aria-hidden />} onClick={onMarkAllRead} data-testid='projects-mark-all-read'>
              Marcar todo como leído
            </Menu.Item>
          )}
          {hasPortfolio && (
            <>
              <Menu.Item leftSection={<IconFilter size={20} aria-hidden />} onClick={onOpenFilters} data-testid='portafolio-ver-filtros'>
                Filtrar y ordenar
              </Menu.Item>
              <Menu.Item
                leftSection={view === 'timeline' ? <IconList size={20} aria-hidden /> : <IconTimeline size={20} aria-hidden />}
                onClick={() => onViewChange(view === 'timeline' ? 'cards' : 'timeline')}
                data-testid='portafolio-vista'
              >
                {view === 'timeline' ? 'Ver agenda' : 'Ver línea de tiempo'}
              </Menu.Item>
              <Menu.Item leftSection={<IconFileTypePdf size={20} aria-hidden />} disabled={exporting} onClick={() => onExport('pdf')} data-testid='portafolio-exportar-pdf'>
                Descargar en PDF
              </Menu.Item>
              <Menu.Item leftSection={<IconFileSpreadsheet size={20} aria-hidden />} disabled={exporting} onClick={() => onExport('xlsx')} data-testid='portafolio-exportar-excel'>
                Descargar en Excel
              </Menu.Item>
            </>
          )}
          {(hasPortfolio || onMarkAllRead) && (onRepositories || onSettings) && <Menu.Divider />}
          {onRepositories && (
            <Menu.Item leftSection={<IconBrandGithub size={20} aria-hidden />} onClick={onRepositories} data-testid='proyectos-repositorios'>
              Repositorios
            </Menu.Item>
          )}
          {onSettings && (
            <Menu.Item leftSection={<IconSettings size={20} aria-hidden />} onClick={onSettings} data-testid='proyectos-configuracion'>
              Configuración
            </Menu.Item>
          )}
          </>
        )
      }
    />
  );
}
