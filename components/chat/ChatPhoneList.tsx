'use client';

import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Badge, Box, Button, Group, SimpleGrid, Text } from '@mantine/core';
import { IconRobot, IconSearch, IconUser, IconUsersGroup, type Icon } from '@tabler/icons-react';
import { groupAgentsByCompany, type ChatAgentDto, type ChatConversationDto } from '../../lib/chat/client';
import { agentKey, conversationKey, formatUnread } from '../../lib/chat/rail';
import { CHAT_TABS, chatTabForKey, readChatTab, saveChatTab, splitPinned, type ChatTab } from '../../lib/chat/phone-chat-tabs';

const TAB_ICONS = { agents: IconRobot, groups: IconUsersGroup, people: IconUser } satisfies Record<ChatTab, Icon>;
const PANEL_ID = 'chat-phone-panel';
const tabId = (tab: ChatTab) => `chat-phone-tab-${tab}`;

function Section({ title, count, children }: { title?: string; count?: number; children: ReactNode }) {
  return (
    <Box mb='lg' className='chat-folder'>
      {title && (
        <Group gap='xs' mb='sm' className='chat-folder__header'>
          <Text component='h2' fw={700} size='sm'>
            {title}
          </Text>
          <Badge size='xs' variant='light' color='gray' className='chat-folder__count'>
            {count}
          </Badge>
        </Group>
      )}
      <SimpleGrid cols={1} spacing='sm'>
        {children}
      </SimpleGrid>
    </Box>
  );
}

function Empty({ icon: EmptyIcon, title, hint, action }: { icon: Icon; title: string; hint: ReactNode; action?: ReactNode }) {
  return (
    <div className='ios-empty'>
      <div className='ios-empty__icon'>
        <EmptyIcon size={26} aria-hidden />
      </div>
      <h2 className='text-lg font-semibold mb-1'>{title}</h2>
      <p className='ios-process-hub__subtitle mb-4'>{hint}</p>
      {action}
    </div>
  );
}

/**
 * Chat list on phones: «Personas», «Grupos» and «Agentes» in tabs (2026-12-25). A search
 * covers the three and hides the tabs, so a result is never in a hidden tab.
 *
 * It unmounts while a conversation is open: the tab comes back from the storage and the scroll position
 * from `scrollRef`, which belongs to the page.
 */
export default function ChatPhoneList({
  agents,
  groups,
  people,
  unread,
  pins,
  searching,
  onClearSearch,
  messageResults,
  hasMessageResults,
  canCreateGroups,
  canMessagePeople,
  totalAgents,
  scrollRef,
  renderAgent,
  renderGroup,
  renderPerson,
}: {
  /** The three lists, already filtered by the search. */
  agents: ChatAgentDto[];
  groups: ChatConversationDto[];
  people: ChatConversationDto[];
  unread: Record<ChatTab, number>;
  pins: readonly string[];
  searching: boolean;
  onClearSearch: () => void;
  messageResults: ReactNode;
  /** Messages found, or still being searched: then «nothing matches» would be false. */
  hasMessageResults: boolean;
  canCreateGroups: boolean;
  canMessagePeople: boolean;
  totalAgents: number;
  scrollRef: RefObject<number>;
  renderAgent: (agent: ChatAgentDto, key: string) => ReactNode;
  renderGroup: (group: ChatConversationDto) => ReactNode;
  renderPerson: (conversation: ChatConversationDto) => ReactNode;
}) {
  // Rendered only after the phone width is known, so never on the server: the storage can be read here.
  const [tab, setTab] = useState<ChatTab>(readChatTab);
  const tabRefs = useRef<Partial<Record<ChatTab, HTMLButtonElement | null>>>({});

  useLayoutEffect(() => {
    if (scrollRef.current > 0) window.scrollTo({ top: scrollRef.current, behavior: 'instant' });
    const onScroll = () => {
      scrollRef.current = window.scrollY;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [scrollRef]);

  const pinnedAgents = useMemo(() => splitPinned(agents, (a) => agentKey(a.idAgent), pins), [agents, pins]);
  const folders = useMemo(() => groupAgentsByCompany(pinnedAgents.rest), [pinnedAgents]);
  const conversations = useMemo(() => {
    const keyOf = (c: ChatConversationDto) => conversationKey(c.id);
    return { groups: splitPinned(groups, keyOf, pins), people: splitPinned(people, keyOf, pins) };
  }, [groups, people, pins]);

  if (searching) {
    const nothing = agents.length + groups.length + people.length === 0;
    return (
      <div data-testid='chat-phone-search-results'>
        {(!nothing || hasMessageResults) && messageResults}
        {agents.length > 0 && (
          <Section title='Agentes' count={agents.length}>
            {agents.map((agent) => renderAgent(agent, String(agent.idAgent)))}
          </Section>
        )}
        {groups.length > 0 && (
          <Section title='Grupos' count={groups.length}>
            {groups.map(renderGroup)}
          </Section>
        )}
        {people.length > 0 && (
          <Section title='Personas' count={people.length}>
            {people.map(renderPerson)}
          </Section>
        )}
        {nothing && !hasMessageResults && (
          <Empty
            icon={IconSearch}
            title='Nada coincide con su búsqueda'
            hint='Pruebe con otro nombre o limpie el filtro.'
            action={
              <Button variant='light' size='md' onClick={onClearSearch}>
                Limpiar búsqueda
              </Button>
            }
          />
        )}
      </div>
    );
  }

  const choose = (next: ChatTab) => {
    if (next === tab) return;
    setTab(next);
    saveChatTab(next);
    window.scrollTo({ top: 0, behavior: 'instant' });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const next = chatTabForKey(tab, event.key);
    if (!next) return;
    event.preventDefault();
    choose(next);
    tabRefs.current[next]?.focus();
  };

  const conversationPanel = (
    { pinned, rest }: { pinned: ChatConversationDto[]; rest: ChatConversationDto[] },
    render: (conversation: ChatConversationDto) => ReactNode
  ) => (
    <>
      {pinned.length > 0 && (
        <Section title='Anclados' count={pinned.length}>
          {pinned.map(render)}
        </Section>
      )}
      {rest.length > 0 && (
        <Section title={pinned.length > 0 ? 'Recientes' : undefined} count={rest.length}>
          {rest.map(render)}
        </Section>
      )}
    </>
  );

  return (
    <>
      <div className='chat-phone-tabs' role='tablist' aria-label='Tipos de chat' onKeyDown={onKeyDown}>
        {CHAT_TABS.map(({ id, label }) => {
          const active = id === tab;
          const badge = formatUnread(unread[id]);
          const TabIcon = TAB_ICONS[id];
          return (
            <button
              key={id}
              ref={(node) => {
                tabRefs.current[id] = node;
              }}
              type='button'
              role='tab'
              id={tabId(id)}
              aria-selected={active}
              aria-controls={PANEL_ID}
              aria-label={unread[id] > 0 ? `${label}, ${unread[id]} sin leer` : label}
              tabIndex={active ? 0 : -1}
              className='chat-phone-tabs__tab'
              onClick={() => choose(id)}
            >
              <span className='chat-phone-tabs__ring'>
                <span className='chat-phone-tabs__circle'>
                  <TabIcon size={26} stroke={1.8} aria-hidden />
                </span>
                {badge && (
                  <span className='chat-phone-tabs__unread' aria-hidden>
                    {badge}
                  </span>
                )}
              </span>
              <span className='chat-phone-tabs__label'>{label}</span>
            </button>
          );
        })}
      </div>

      <div role='tabpanel' id={PANEL_ID} aria-labelledby={tabId(tab)}>
        {tab === 'agents' &&
          (agents.length === 0 ? (
            <Empty icon={TAB_ICONS.agents} title='Aún no tiene asistentes' hint='Cuando le habiliten un asistente, aparecerá aquí.' />
          ) : (
            <>
              {pinnedAgents.pinned.length > 0 && (
                <Section title='Anclados' count={pinnedAgents.pinned.length}>
                  {pinnedAgents.pinned.map((agent) => renderAgent(agent, String(agent.idAgent)))}
                </Section>
              )}
              {folders.map((folder) => (
                <Section key={folder.idCompany} title={folder.companyName} count={folder.agents.length}>
                  {folder.agents.map((agent) => renderAgent(agent, `${folder.idCompany}-${agent.idAgent}`))}
                </Section>
              ))}
              <Text size='xs' className='chat-text-muted'>
                {totalAgents === 1 ? '1 asistente disponible' : `${totalAgents} asistentes disponibles`}
              </Text>
            </>
          ))}
        {tab === 'groups' &&
          (groups.length === 0 ? (
            <Empty
              icon={TAB_ICONS.groups}
              title='Todavía no hay grupos'
              hint={canCreateGroups ? <>Cree uno con el <b>+</b>.</> : 'Cuando lo agreguen a un grupo, aparecerá aquí.'}
            />
          ) : (
            conversationPanel(conversations.groups, renderGroup)
          ))}
        {tab === 'people' &&
          (people.length === 0 ? (
            <Empty
              icon={TAB_ICONS.people}
              title='Todavía no ha conversado con nadie'
              hint={canMessagePeople ? <>Escríbale a alguien con el <b>+</b>.</> : 'Cuando alguien le escriba, aparecerá aquí.'}
            />
          ) : (
            conversationPanel(conversations.people, renderPerson)
          ))}
      </div>
    </>
  );
}
