'use client';

import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Loader, Menu, TextInput, UnstyledButton } from '@mantine/core';
import { useWindowEvent } from '@mantine/hooks';
import { IconAdjustmentsHorizontal, IconPlus, IconSearch } from '@tabler/icons-react';
import css from './phoneScreen.module.css';

/**
 * Top of a phone screen (2026-12-25): title, «Opciones» with every tool by its name, one «+» and the
 * search. Same menu classes as the chat list (globals.css, chat-phone-*).
 */
export default function PhoneScreenHeader({
  title,
  titleTestId,
  tabs,
  search = '',
  onSearch,
  searchPlaceholder,
  searchLabel,
  activeFilters = 0,
  onClearFilters,
  options,
  busy,
  create,
  testId,
}: {
  title: string;
  titleTestId?: string;
  /** Tabs of the screen: under the title on a phone, beside the search on a computer. */
  tabs?: ReactNode;
  /** Without `onSearch` there is no search field. */
  search?: string;
  onSearch?: (value: string) => void;
  searchPlaceholder?: string;
  searchLabel?: string;
  activeFilters?: number;
  onClearFilters?: () => void;
  /** Menu items; without them there is no «Opciones». */
  options?: ReactNode;
  /** A tool of the menu is working. */
  busy?: boolean;
  create?: { label: string; onClick: () => void; testId?: string };
  /** Prefix of the test ids. */
  testId: string;
}) {
  const [opened, setOpened] = useState(false);
  // The focus stays outside the menu (like the chat menus), so the Escape key is read here.
  useWindowEvent('keydown', (event) => {
    if (event.key === 'Escape') setOpened(false);
  });

  const field = onSearch && (
    <TextInput
      type='search'
      classNames={{ input: css.search }}
      placeholder={searchPlaceholder}
      leftSection={<IconSearch size={20} aria-hidden />}
      leftSectionWidth={44}
      value={search}
      onChange={(e) => onSearch(e.currentTarget.value)}
      aria-label={searchLabel}
    />
  );

  return (
    <div className={css.header}>
      <div className={css.titleRow}>
        <h1 className={css.title} data-testid={titleTestId}>
          {title}
        </h1>
        <div className={`chat-phone-actions ${css.actions}`}>
          {/* Takes the tap outside the open menu, so it does not open the row under the finger. */}
          {opened && createPortal(<div className='chat-menu-catcher' onClick={() => setOpened(false)} aria-hidden />, document.body)}
          {options && (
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
                  data-testid={`${testId}-options`}
                >
                  {busy ? <Loader size={18} color='currentColor' /> : <IconAdjustmentsHorizontal size={20} stroke={1.8} aria-hidden />}
                  Opciones
                  {activeFilters > 0 && <span className={css.filterCount}>{activeFilters}</span>}
                </UnstyledButton>
              </Menu.Target>
              <Menu.Dropdown>{options}</Menu.Dropdown>
            </Menu>
          )}
          {create && (
            <UnstyledButton className='chat-new-button' aria-label={create.label} onClick={create.onClick} data-testid={create.testId}>
              <IconPlus size={26} stroke={2.2} aria-hidden />
            </UnstyledButton>
          )}
        </div>
      </div>
      {tabs ? <div className={css.bar}>{tabs}{field}</div> : field}
      {activeFilters > 0 && (
        <div className={css.filterLine} data-testid={`${testId}-active-filters`}>
          <span>{activeFilters === 1 ? '1 filtro activo' : `${activeFilters} filtros activos`}</span>
          <UnstyledButton className={css.textButton} onClick={onClearFilters}>
            Quitar
          </UnstyledButton>
        </div>
      )}
    </div>
  );
}
