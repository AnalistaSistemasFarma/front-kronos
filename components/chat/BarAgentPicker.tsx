'use client';

import { Badge, Button, Drawer, Text, UnstyledButton } from '@mantine/core';
import { IconCheck, IconWand } from '@tabler/icons-react';
import AgentAvatar from './AgentAvatar';
import type { ChatAgentDto, ChatStatusDto } from '../../lib/chat/client';
import { formatUnread, type ChatRailItem } from '../../lib/chat/rail';

/** Sheet to choose which assistant shows in the phone bar. `chosenId` 0 = automatic. */
export default function BarAgentPicker({
  opened,
  onClose,
  items,
  agents,
  statusByAgent,
  chosenId,
  automatic,
  onChoose,
  onOpenChat,
}: {
  opened: boolean;
  onClose: () => void;
  /** The assistants, already in order (sortBarAgentItems). */
  items: ChatRailItem[];
  agents: readonly ChatAgentDto[];
  statusByAgent: Map<number, ChatStatusDto | null>;
  chosenId: number;
  /** The one the automatic rule gives. */
  automatic: ChatAgentDto | null;
  onChoose: (idAgent: number) => void;
  onOpenChat: (item: ChatRailItem) => void;
}) {
  const byId = new Map(agents.map((agent) => [agent.idAgent, agent]));
  const choose = (idAgent: number) => {
    onChoose(idAgent);
    onClose();
  };
  const check = <IconCheck size={22} stroke={2.4} className='bar-agent-row__check' aria-hidden />;

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position='bottom'
      size='auto'
      radius='lg'
      padding='md'
      title={
        <Text component='span' fw={700} size='lg'>
          Agente de la barra
        </Text>
      }
      closeButtonProps={{ 'aria-label': 'Cerrar', size: 44 }}
      classNames={{ content: 'chat-hoja' }}
      styles={{ header: { backgroundColor: 'inherit' } }}
    >
      <ul data-testid='bar-agent-picker' style={{ listStyle: 'none', margin: 0, padding: '0 0 12px' }}>
        <li className='bar-agent-row' data-current={chosenId === 0 || undefined}>
          <UnstyledButton className='bar-agent-row__choose' aria-pressed={chosenId === 0} onClick={() => choose(0)}>
            <span className='bar-agent-row__auto'>
              <IconWand size={22} stroke={1.8} aria-hidden />
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <Text component='span' display='block' fw={600}>
                Automático
              </Text>
              <Text component='span' display='block' size='sm' className='chat-text-muted'>
                {automatic ? `Ahora es ${automatic.displayName}` : 'Sin botón: no tiene un agente propio'}
              </Text>
            </span>
            {chosenId === 0 && check}
          </UnstyledButton>
        </li>
        {items.map((item) => {
          const agent = item.idAgent ? byId.get(item.idAgent) : undefined;
          if (!agent) return null;
          const current = chosenId === agent.idAgent;
          const unread = formatUnread(item.unread);
          return (
            <li key={item.key} className='bar-agent-row' data-current={current || undefined}>
              <UnstyledButton
                className='bar-agent-row__choose'
                aria-pressed={current}
                aria-label={`${agent.displayName}${item.unread > 0 ? `, ${item.unread} sin leer` : ''}`}
                onClick={() => choose(agent.idAgent)}
              >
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
                <Text component='span' fw={600} truncate style={{ flex: 1, minWidth: 0 }}>
                  {agent.displayName}
                </Text>
                {unread && (
                  <Badge color='red' size='md' circle={unread.length === 1} style={{ flexShrink: 0 }}>
                    {unread}
                  </Badge>
                )}
                {current && check}
              </UnstyledButton>
              <Button
                variant='subtle'
                size='compact-md'
                h={44}
                style={{ flexShrink: 0, color: 'var(--phone-accent)' }}
                aria-label={`Abrir chat con ${agent.displayName}`}
                onClick={() => {
                  onClose();
                  onOpenChat(item);
                }}
              >
                Abrir chat
              </Button>
            </li>
          );
        })}
      </ul>
    </Drawer>
  );
}
