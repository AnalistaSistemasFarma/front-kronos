'use client';

import { useEffect, useState } from 'react';
import { Badge, Button, Group, Modal, Paper, ScrollArea, Skeleton, Stack, Text, ThemeIcon } from '@mantine/core';
import { IconCalendarCheck, IconCalendarEvent } from '@tabler/icons-react';
import { UPCOMING_RENEWAL_DAYS, splitRenewals } from '../../lib/it-dashboard/renewals';
import { kindLabel, type SoftwareItem } from '../../lib/it-dashboard/software';
import { formatDate } from './assetFormat';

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
 * «No tiene renovaciones pendientes». Below, a small box with the renewals of
 * the next 7 days (2026-12-22). Shown once per page load.
 */
export default function RenewalsTodayModal({ onOpenSoftware }: { onOpenSoftware: () => void }) {
  const [opened, setOpened] = useState(true);
  const [items, setItems] = useState<SoftwareItem[] | null>(null);
  const [upcoming, setUpcoming] = useState<Array<SoftwareItem & { daysLeft: number }>>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/it-dashboard/software', { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error('load');
        const split = splitRenewals((json.items ?? []) as SoftwareItem[], todayIso());
        if (!cancelled) {
          setItems(split.today);
          setUpcoming(split.upcoming);
        }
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
      {items != null ? (
        <Paper withBorder radius='md' p='sm' mt='md'>
          <Group justify='space-between' mb={6} wrap='nowrap'>
            <Text size='sm' fw={600}>
              {`Próximos ${UPCOMING_RENEWAL_DAYS} días`}
            </Text>
            <Badge size='sm' variant='light' color={upcoming.length ? 'orange' : 'gray'}>
              {upcoming.length}
            </Badge>
          </Group>
          {upcoming.length === 0 ? (
            <Text size='xs' c='dimmed'>
              {`No hay renovaciones en los próximos ${UPCOMING_RENEWAL_DAYS} días.`}
            </Text>
          ) : (
            <ScrollArea.Autosize mah={200} type='auto'>
              <Stack gap={8}>
                {upcoming.map((i) => (
                  <Group key={i.id} justify='space-between' wrap='nowrap' gap='sm'>
                    <Stack gap={0} style={{ minWidth: 0 }}>
                      <Text size='sm' fw={500} truncate>
                        {i.description}
                      </Text>
                      <Text size='xs' c='dimmed' truncate>
                        {[kindLabel(i.kind), i.company].filter(Boolean).join(' · ')}
                      </Text>
                    </Stack>
                    <Stack gap={0} align='flex-end' style={{ flexShrink: 0 }}>
                      <Text size='xs' fw={600}>
                        {i.daysLeft === 1 ? 'Mañana' : `En ${i.daysLeft} días`}
                      </Text>
                      <Text size='xs' c='dimmed'>
                        {formatDate(i.expirationDate)}
                      </Text>
                    </Stack>
                  </Group>
                ))}
              </Stack>
            </ScrollArea.Autosize>
          )}
        </Paper>
      ) : null}
      <Group justify='flex-end' mt='md' gap='xs'>
        {hasItems || upcoming.length > 0 ? (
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
