'use client';

import { useEffect, useState } from 'react';
import { Badge, Button, Group, Modal, Paper, Skeleton, Stack, Text, ThemeIcon } from '@mantine/core';
import { IconCalendarCheck, IconCalendarEvent } from '@tabler/icons-react';
import { kindLabel, type SoftwareItem } from '../../lib/it-dashboard/software';

/** Color per software kind (keys are the stored values of it_software.kind). */
const KIND_COLOR: Record<string, string> = Object.fromEntries([
  ['software', 'blue'],
  ['certificado', 'grape'],
  ['dominio', 'teal'],
]);

const todayIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });

/**
 * Pop-up shown when the Dashboard TI opens (requested 2026-11-30): renewals of
 * software, certificates and domains due today, in every company, or
 * «No tiene renovaciones pendientes». Shown once per page load.
 */
export default function RenewalsTodayModal({ onOpenSoftware }: { onOpenSoftware: () => void }) {
  const [opened, setOpened] = useState(true);
  const [items, setItems] = useState<SoftwareItem[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/it-dashboard/software', { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error('load');
        const today = todayIso();
        const list = ((json.items ?? []) as SoftwareItem[]).filter((i) => (i.expirationDate ?? '').slice(0, 10) === today);
        if (!cancelled) setItems(list);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Without access or on error the pop-up is not shown (the dashboard shows its own message).
  if (failed) return null;

  const today = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Bogota' }).format(
    new Date()
  );
  const hasItems = (items?.length ?? 0) > 0;

  return (
    <Modal
      opened={opened}
      onClose={() => setOpened(false)}
      centered
      radius='md'
      size='md'
      title={
        <Group gap='sm' wrap='nowrap'>
          <ThemeIcon variant='light' radius='md' size='lg' color={hasItems ? 'orange' : 'teal'}>
            {hasItems ? <IconCalendarEvent size={20} /> : <IconCalendarCheck size={20} />}
          </ThemeIcon>
          <Stack gap={0}>
            <Text fw={700}>Renovaciones de hoy</Text>
            <Text size='xs' c='dimmed'>
              {today}
            </Text>
          </Stack>
        </Group>
      }
    >
      {items == null ? (
        <Skeleton height={60} />
      ) : !hasItems ? (
        <Text ta='center' py='md' fw={500}>
          No tiene renovaciones pendientes.
        </Text>
      ) : (
        <Stack gap='xs'>
          <Text size='sm'>{`Hoy vence(n) ${items.length} registro(s):`}</Text>
          {items.map((i) => (
            <Paper key={i.id} withBorder radius='sm' px='sm' py={6}>
              <Group gap={6} wrap='nowrap'>
                <Badge size='xs' variant='light' color={KIND_COLOR[i.kind] ?? 'gray'}>
                  {kindLabel(i.kind)}
                </Badge>
                <Text size='sm' fw={600} lineClamp={1}>
                  {i.description}
                </Text>
              </Group>
              <Text size='xs' c='dimmed'>
                {[i.company, i.provider].filter(Boolean).join(' · ') || '—'}
              </Text>
            </Paper>
          ))}
        </Stack>
      )}
      <Group justify='flex-end' mt='md' gap='xs'>
        {hasItems ? (
          <Button
            variant='light'
            onClick={() => {
              setOpened(false);
              onOpenSoftware();
            }}
          >
            Ver en Software
          </Button>
        ) : null}
        <Button onClick={() => setOpened(false)}>Aceptar</Button>
      </Group>
    </Modal>
  );
}
