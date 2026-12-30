'use client';

import { Avatar, Badge, Group, Text } from '@mantine/core';
import { IconFlask, IconSettings } from '@tabler/icons-react';
import type { ChangeAuthor } from '../../../lib/agent-controls/authors';
import AgentAvatar from '../AgentAvatar';

const fullMoment = (iso: string) => new Date(iso).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Photo or initials, full name, date and time. A test user or the system says so. */
export function AuthorLine({ email, author, at }: { email: string; author?: ChangeAuthor; at: string }) {
  const who = author ?? { name: email, avatarUrl: null, kind: 'person' as const };
  return (
    <Group gap='xs' wrap='nowrap' data-testid='change-author'>
      {who.kind === 'person' ? (
        <AgentAvatar code={email} displayName={who.name} avatarUrl={who.avatarUrl} size={32} showStatus={false} withTooltip={false} />
      ) : (
        <Avatar size={32} radius='xl' color='gray' aria-hidden style={{ flexShrink: 0 }}>
          {who.kind === 'test' ? <IconFlask size={18} /> : <IconSettings size={18} />}
        </Avatar>
      )}
      <div style={{ minWidth: 0 }}>
        <Group gap={6}>
          <Text size='sm' fw={600} style={{ overflowWrap: 'anywhere' }}>
            {who.name}
          </Text>
          {who.kind === 'test' && <Badge size='sm' color='yellow' variant='light' tt='none'>Usuario de prueba</Badge>}
          {who.kind === 'system' && <Badge size='sm' color='gray' variant='light' tt='none'>Cambio automático</Badge>}
        </Group>
        <Text size='xs' c='dimmed'>
          {fullMoment(at)}
        </Text>
      </div>
    </Group>
  );
}
