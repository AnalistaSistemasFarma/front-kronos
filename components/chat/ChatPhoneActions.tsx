'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Menu, UnstyledButton } from '@mantine/core';
import { useWindowEvent } from '@mantine/hooks';
import {
  IconAdjustmentsHorizontal,
  IconChevronLeft,
  IconHierarchy2,
  IconLayoutGrid,
  IconList,
  IconPin,
  IconPlus,
  IconRobot,
  IconSend,
  IconShieldLock,
  IconUser,
  IconUsers,
  IconVolume,
} from '@tabler/icons-react';
import { ChatSoundItems } from './ChatSoundMenu';
import { CHAT_BAR_AGENT_EVENT, CHAT_RAIL_DRAWER_EVENT, type ChatCreateKind } from '../../lib/chat/rail';

/**
 * Actions of the chat list on phones (2026-12-25, redesign approved by Nicolás Rivera): one «+» for
 * everything that starts a conversation, and «Opciones» with the tools that were unlabelled icons.
 *
 * Like the other touch menus of the chat, they do not trap or return the focus: moving it by code
 * on a touch screen scrolls the page and closes the menu.
 */

const NEW_ITEMS = {
  persona: { label: 'Nuevo chat', hint: 'Con una persona', icon: IconUser },
  grupo: { label: 'Nuevo grupo', hint: 'Con varias personas', icon: IconUsers },
} as const;

type NewKind = keyof typeof NEW_ITEMS;

/** The focus stays outside the menu, so Mantine's own Escape handler does not see the key. */
function useCloseOnEscape(close: () => void) {
  useWindowEvent('keydown', (event) => {
    if (event.key === 'Escape') close();
  });
}

/**
 * Takes the tap outside an open menu. Mantine closes on touch start, and the click that follows
 * would open the chat under the finger.
 */
function TapCatcher({ dim = false, onTap }: { dim?: boolean; onTap: () => void }) {
  return createPortal(
    <div className={`chat-menu-catcher${dim ? ' chat-menu-catcher--dim' : ''}`} onClick={onTap} aria-hidden />,
    document.body
  );
}

function NewChatMenu({ kinds, onCreate }: { kinds: NewKind[]; onCreate: (kind: NewKind) => void }) {
  const [opened, setOpened] = useState(false);
  useCloseOnEscape(() => setOpened(false));
  if (kinds.length === 0) return null;

  return (
    <>
      {opened && <TapCatcher dim onTap={() => setOpened(false)} />}
      <Menu
        opened={opened}
        onChange={setOpened}
        closeOnClickOutside={false}
        position='bottom-end'
        offset={8}
        width={216}
        radius={14}
        shadow='md'
        trapFocus={false}
        returnFocus={false}
        menuItemTabIndex={0}
        classNames={{ dropdown: 'chat-phone-menu', item: 'chat-phone-menu__item' }}
      >
        <Menu.Target>
          <UnstyledButton
            className={`chat-new-button${opened ? ' chat-new-button--open' : ''}`}
            aria-label={opened ? 'Cerrar el menú de nuevo chat' : 'Nuevo chat o grupo'}
            data-testid='chat-new'
          >
            <IconPlus size={26} stroke={2.2} aria-hidden />
          </UnstyledButton>
        </Menu.Target>
        <Menu.Dropdown>
          {kinds.map((kind) => {
            const { label, hint, icon: ItemIcon } = NEW_ITEMS[kind];
            return (
              <Menu.Item key={kind} leftSection={<ItemIcon size={24} stroke={1.8} aria-hidden />} onClick={() => onCreate(kind)}>
                <span className='chat-phone-menu__title'>{label}</span>
                <span className='chat-phone-menu__hint'>{hint}</span>
              </Menu.Item>
            );
          })}
        </Menu.Dropdown>
      </Menu>
    </>
  );
}

export default function ChatPhoneActions({
  createKinds,
  onCreate,
  canViewControls,
  canViewOrgChart,
  hasPins,
  canChooseBarAgent,
  viewMode,
  onViewModeChange,
}: {
  /** What this person may create (chatCreateOptions). */
  createKinds: ChatCreateKind[];
  onCreate: (kind: ChatCreateKind) => void;
  canViewControls: boolean;
  canViewOrgChart: boolean;
  /** There are chats, so the drawer with the pinned ones can open. */
  hasPins: boolean;
  /** The person can use more than one assistant. */
  canChooseBarAgent: boolean;
  viewMode: 'grid' | 'list';
  onViewModeChange: (mode: 'grid' | 'list') => void;
}) {
  const router = useRouter();
  const [opened, setOpened] = useState(false);
  const [showSounds, setShowSounds] = useState(false);
  useCloseOnEscape(() => setOpened(false));
  const newKinds = createKinds.filter((kind): kind is NewKind => kind in NEW_ITEMS);

  const change = (next: boolean) => {
    setOpened(next);
    if (next) setShowSounds(false);
  };

  return (
    <div className='chat-phone-actions'>
      {opened && <TapCatcher onTap={() => setOpened(false)} />}
      <Menu
        opened={opened}
        onChange={change}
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
          <UnstyledButton className='chat-options-button' data-testid='chat-options'>
            <IconAdjustmentsHorizontal size={20} stroke={1.8} aria-hidden />
            Opciones
          </UnstyledButton>
        </Menu.Target>
        <Menu.Dropdown>
          {showSounds ? (
            <>
              <Menu.Item closeMenuOnClick={false} leftSection={<IconChevronLeft size={20} aria-hidden />} onClick={() => setShowSounds(false)}>
                Volver a opciones
              </Menu.Item>
              <Menu.Divider />
              <ChatSoundItems />
            </>
          ) : (
            <>
              {hasPins && (
                <Menu.Item
                  leftSection={<IconPin size={20} aria-hidden />}
                  onClick={() => window.dispatchEvent(new Event(CHAT_RAIL_DRAWER_EVENT))}
                >
                  Chats anclados
                </Menu.Item>
              )}
              {canChooseBarAgent && (
                <Menu.Item
                  leftSection={<IconRobot size={20} aria-hidden />}
                  onClick={() => window.dispatchEvent(new Event(CHAT_BAR_AGENT_EVENT))}
                >
                  Agente de la barra
                </Menu.Item>
              )}
              {createKinds.includes('masivo') && (
                <Menu.Item leftSection={<IconSend size={20} aria-hidden />} onClick={() => onCreate('masivo')}>
                  Enviar a todos
                </Menu.Item>
              )}
              {canViewControls && (
                <Menu.Item
                  leftSection={<IconShieldLock size={20} aria-hidden />}
                  onClick={() => router.push('/process/chat/controls')}
                  data-testid='chat-agent-controls-phone'
                >
                  Controles del agente
                </Menu.Item>
              )}
              {canViewOrgChart && (
                <Menu.Item leftSection={<IconHierarchy2 size={20} aria-hidden />} onClick={() => router.push('/process/chat/organigrama')}>
                  Organigrama
                </Menu.Item>
              )}
              <Menu.Item closeMenuOnClick={false} leftSection={<IconVolume size={20} aria-hidden />} onClick={() => setShowSounds(true)}>
                Sonido de mensajes
              </Menu.Item>
              <Menu.Item
                leftSection={viewMode === 'grid' ? <IconList size={20} aria-hidden /> : <IconLayoutGrid size={20} aria-hidden />}
                onClick={() => onViewModeChange(viewMode === 'grid' ? 'list' : 'grid')}
              >
                {viewMode === 'grid' ? 'Vista en lista' : 'Vista en tarjetas'}
              </Menu.Item>
            </>
          )}
        </Menu.Dropdown>
      </Menu>
      <NewChatMenu kinds={newKinds} onCreate={onCreate} />
    </div>
  );
}
