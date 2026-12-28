'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { createPortal } from 'react-dom';
import { IconMessages, IconX } from '@tabler/icons-react';
import AgentAvatar from './AgentAvatar';
import PhoneTab from '../layout/PhoneTab';
import { useUiPreference } from '../ui/useUiPreference';
import { useLongPress } from '../../hooks/useLongPress';
import type { ChatAgentDto, ChatStatusDto } from '../../lib/chat/client';
import { barAgent, pickPersonalAgent, sortBarAgentItems } from '../../lib/chat/personal-agent';
import { CHAT_BAR_AGENT_EVENT, agentKey, formatUnread, railItemHref, type ChatRailItem } from '../../lib/chat/rail';
import { PHONE_TAB_ORDER } from '../../lib/navigation/phoneTabBar';
import { DEFAULT_BAR_AGENT_PREF, PREF_BAR_AGENT, normalizeBarAgentPref, type BarAgentPref } from '../../lib/ui/preferences';

const BarAgentPicker = dynamic(() => import('./BarAgentPicker'), { ssr: false });

/**
 * «Chat» and the person's assistant in the phone bar. A tap on the assistant opens its conversation; a long
 * press, or «Opciones» in the chat list, opens the sheet to choose which one shows. Its unread messages count
 * on its button only.
 */
export default function PhoneChatTabs({
  slot,
  agents,
  items,
  statusByAgent,
  pins,
  unread,
  activeKey,
  onOpen,
}: {
  slot: HTMLElement;
  /** The ones the person can use now, so a choice that is no longer available falls back by itself. */
  agents: ChatAgentDto[];
  items: ChatRailItem[];
  statusByAgent: Map<number, ChatStatusDto | null>;
  pins: readonly string[];
  /** Of all the chats. */
  unread: number;
  activeKey: string | null;
  onOpen: (item: ChatRailItem) => void;
}) {
  const pathname = usePathname() ?? '';
  const [raw, setRaw, ready] = useUiPreference<BarAgentPref>(PREF_BAR_AGENT, DEFAULT_BAR_AGENT_PREF);
  const pref = normalizeBarAgentPref(raw);
  const [opened, setOpened] = useState(false);
  const canChoose = agents.length > 1;

  const itemByKey = useMemo(() => new Map(items.map((item) => [item.key as string, item])), [items]);
  const automatic = useMemo(
    () => pickPersonalAgent(agents, pins, (id) => itemByKey.get(agentKey(id))?.lastMessageAt ?? null),
    [agents, pins, itemByKey]
  );
  // Not before the choice is known: another assistant would flash in the bar.
  const agent = ready ? barAgent(agents, pref.agent, automatic) : null;
  const item = agent ? itemByKey.get(agentKey(agent.idAgent)) : undefined;
  const active = Boolean(item) && activeKey === item?.key;
  const chatUnread = unread - (item?.unread ?? 0);

  const save = (change: Partial<BarAgentPref>) => setRaw({ ...pref, hintSeen: true, ...change });
  const openPicker = () => {
    setOpened(true);
    if (!pref.hintSeen) save({});
  };
  const longPress = useLongPress(canChoose ? openPicker : null);

  useEffect(() => {
    const open = () => setOpened(true);
    window.addEventListener(CHAT_BAR_AGENT_EVENT, open);
    return () => window.removeEventListener(CHAT_BAR_AGENT_EVENT, open);
  }, []);

  return (
    <>
      <PhoneTab
        slot={slot}
        order={PHONE_TAB_ORDER.chat}
        href='/process/chat'
        icon={IconMessages}
        label='Chat'
        badge={formatUnread(chatUnread)}
        active={pathname.startsWith('/process/chat') && !active}
        ariaLabel={chatUnread > 0 ? `Chat, ${chatUnread} sin leer` : 'Chat'}
      />
      {agent && item && (
        <PhoneTab
          slot={slot}
          order={PHONE_TAB_ORDER.agent}
          href={railItemHref(item)}
          avatar={
            <AgentAvatar
              code={agent.code}
              displayName={agent.displayName}
              avatarUrl={agent.avatarUrl}
              avatarVersion={agent.avatarVersion}
              status={statusByAgent.get(agent.idAgent) ?? null}
              working={agent.busy}
              size={40}
              showStatus={false}
              withTooltip={false}
            />
          }
          label={agent.displayName}
          badge={formatUnread(item.unread)}
          active={active}
          ariaLabel={`Hablar con ${agent.displayName}${item.unread > 0 ? `, ${item.unread} sin leer` : ''}`}
          testId='phone-agent-tab'
          linkProps={{
            ...longPress,
            draggable: false,
            'aria-description': canChoose ? 'Mantenga oprimido para elegir otro agente' : undefined,
          }}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey) return;
            event.preventDefault();
            onOpen(item);
          }}
        />
      )}
      {canChoose && (
        <BarAgentPicker
          opened={opened}
          onClose={() => setOpened(false)}
          items={sortBarAgentItems(items, agents)}
          agents={agents}
          statusByAgent={statusByAgent}
          chosenId={agents.some((a) => a.idAgent === pref.agent) ? pref.agent : 0}
          automatic={automatic}
          onChoose={(idAgent) => save({ agent: idAgent })}
          onOpenChat={onOpen}
        />
      )}
      {ready &&
        canChoose &&
        !pref.hintSeen &&
        !opened &&
        createPortal(
          <div className='bar-agent-hint' role='status' data-testid='bar-agent-hint'>
            <span>{agent ? 'Mantenga oprimido el agente para cambiarlo.' : 'Ponga un agente en esta barra.'}</span>
            <button type='button' onClick={openPicker}>
              Elegir
            </button>
            <button type='button' onClick={() => save({})} aria-label='Cerrar aviso'>
              <IconX size={18} aria-hidden />
            </button>
          </div>,
          document.body
        )}
    </>
  );
}
