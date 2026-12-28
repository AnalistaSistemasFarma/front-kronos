'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader, Menu, TextInput, UnstyledButton } from '@mantine/core';
import { useWindowEvent } from '@mantine/hooks';
import {
  IconAdjustmentsHorizontal,
  IconBrandGithub,
  IconChecks,
  IconFileSpreadsheet,
  IconFileTypePdf,
  IconFilter,
  IconList,
  IconPlus,
  IconSearch,
  IconSettings,
  IconTimeline,
} from '@tabler/icons-react';
import type { ExportFormat } from '../portfolio/PortfolioExportMenu';
import css from './projectsPhone.module.css';

/**
 * Top of the Projects panel on phones (2026-12-25): title, «Opciones» with every tool by its name,
 * one «+» and the search. Same menu classes as the chat list (globals.css, chat-phone-*).
 */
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
  const [opened, setOpened] = useState(false);
  // The focus stays outside the menu (like the chat menus), so the Escape key is read here.
  useWindowEvent('keydown', (event) => {
    if (event.key === 'Escape') setOpened(false);
  });
  const hasOptions = hasPortfolio || onRepositories !== undefined || onSettings !== undefined || onMarkAllRead !== undefined;

  return (
    <div className={css.header}>
      <div className={css.titleRow}>
        <h1 className={css.title} data-testid='proyectos-titulo'>
          Proyectos
        </h1>
        <div className={`chat-phone-actions ${css.actions}`}>
          {/* Takes the tap outside the open menu, so it does not open the project under the finger. */}
          {opened && createPortal(<div className='chat-menu-catcher' onClick={() => setOpened(false)} aria-hidden />, document.body)}
          {hasOptions && (
            <Menu
              opened={opened}
              onChange={setOpened}
              closeOnClickOutside={false}
              position='bottom-end'
              offset={8}
              width={264}
              radius={14}
              shadow='md'
              trapFocus={false}
              returnFocus={false}
              menuItemTabIndex={0}
              classNames={{ dropdown: 'chat-phone-menu', item: 'chat-phone-menu__item' }}
            >
              <Menu.Target>
                <UnstyledButton
                  className='chat-options-button'
                  aria-label={activeFilters > 0 ? `Opciones, ${activeFilters} ${activeFilters === 1 ? 'filtro activo' : 'filtros activos'}` : undefined}
                  data-testid='projects-options'
                >
                  {exporting ? <Loader size={18} color='currentColor' /> : <IconAdjustmentsHorizontal size={20} stroke={1.8} aria-hidden />}
                  Opciones
                  {activeFilters > 0 && <span className={css.filterCount}>{activeFilters}</span>}
                </UnstyledButton>
              </Menu.Target>
              <Menu.Dropdown>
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
              </Menu.Dropdown>
            </Menu>
          )}
          {canCreate && (
            <UnstyledButton className='chat-new-button' aria-label='Nuevo proyecto' onClick={onCreate} data-testid='proyectos-nuevo'>
              <IconPlus size={26} stroke={2.2} aria-hidden />
            </UnstyledButton>
          )}
        </div>
      </div>
      <TextInput
        type='search'
        classNames={{ input: css.search }}
        placeholder='Buscar proyecto'
        leftSection={<IconSearch size={20} aria-hidden />}
        leftSectionWidth={44}
        value={search}
        onChange={(e) => onSearch(e.currentTarget.value)}
        aria-label='Buscar proyectos por nombre, empresa o asistente'
      />
      {activeFilters > 0 && (
        <div className={css.filterLine} data-testid='projects-active-filters'>
          <span>{activeFilters === 1 ? '1 filtro activo' : `${activeFilters} filtros activos`}</span>
          <UnstyledButton className={css.textButton} onClick={onClearFilters}>
            Quitar
          </UnstyledButton>
        </div>
      )}
    </div>
  );
}
