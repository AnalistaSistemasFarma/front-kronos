'use client';

import { useMemo, useState } from 'react';
import { ActionIcon, Badge, Box, Button, Group, Paper, Popover, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconCalendarEvent, IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
import {
  MONTH_NAMES,
  WEEKDAY_NAMES,
  groupByExpiration,
  monthGrid,
  shiftMonth,
} from '../../lib/it-dashboard/expiryCalendar';
import { expiryState, kindLabel, type SoftwareItem } from '../../lib/it-dashboard/software';

/** Color per software kind (keys are the stored values of it_software.kind). */
const KIND_COLOR: Record<string, string> = Object.fromEntries([
  ['software', 'blue'],
  ['certificado', 'grape'],
  ['dominio', 'teal'],
]);
const STATE_COLOR: Record<string, string> = { expired: 'red', soon: 'orange', ok: 'teal', none: 'gray' };

const todayIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });

/**
 * Month calendar shown when the «Software» window opens: every day with an
 * expiring software, certificate or domain is marked; a click on the day lists
 * them and a click on an item opens it.
 */
export default function ExpiryCalendar({ items, onOpen }: { items: SoftwareItem[]; onOpen: (item: SoftwareItem) => void }) {
  const today = todayIso();
  const [view, setView] = useState(() => ({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) }));
  const [openDay, setOpenDay] = useState<string | null>(null);

  const weeks = useMemo(() => monthGrid(view.year, view.month), [view]);
  const byDay = useMemo(() => groupByExpiration(items), [items]);
  const monthPrefix = `${view.year}-${String(view.month).padStart(2, '0')}`;
  const inMonth = items.filter((i) => i.expirationDate.startsWith(monthPrefix)).length;

  const go = (delta: number) => {
    setOpenDay(null);
    setView((v) => shiftMonth(v.year, v.month, delta));
  };

  return (
    <Paper withBorder radius='md' p='sm'>
      <Group justify='space-between' mb='xs' wrap='wrap'>
        <Group gap='xs'>
          <IconCalendarEvent size={18} />
          <Text fw={700}>Vencimientos</Text>
          <Text size='xs' c='dimmed'>
            {`${inMonth} en ${MONTH_NAMES[view.month - 1].toLowerCase()}`}
          </Text>
        </Group>
        <Group gap={4}>
          <ActionIcon variant='subtle' aria-label='Mes anterior' onClick={() => go(-1)}>
            <IconChevronLeft size={18} />
          </ActionIcon>
          <Text fw={600} w={150} ta='center'>
            {`${MONTH_NAMES[view.month - 1]} ${view.year}`}
          </Text>
          <ActionIcon variant='subtle' aria-label='Mes siguiente' onClick={() => go(1)}>
            <IconChevronRight size={18} />
          </ActionIcon>
          <Button
            size='compact-xs'
            variant='light'
            onClick={() => {
              setOpenDay(null);
              setView({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) });
            }}
          >
            Hoy
          </Button>
        </Group>
      </Group>

      <Box style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4 }}>
        {WEEKDAY_NAMES.map((d) => (
          <Text key={d} size='xs' c='dimmed' ta='center' fw={600}>
            {d}
          </Text>
        ))}
        {weeks.flat().map((cell) => {
          const list = byDay.get(cell.iso) ?? [];
          const isToday = cell.iso === today;
          const worst = list.some((i) => expiryState(i.expirationDate) === 'expired')
            ? 'expired'
            : list.some((i) => expiryState(i.expirationDate) === 'soon')
              ? 'soon'
              : 'ok';
          const box = (
            <UnstyledButton
              onClick={() => list.length && setOpenDay((cur) => (cur === cell.iso ? null : cell.iso))}
              aria-label={list.length ? `${cell.day}: ${list.length} vencimiento(s)` : String(cell.day)}
              style={{
                display: 'block',
                width: '100%',
                minHeight: 58,
                padding: 4,
                borderRadius: 'var(--mantine-radius-sm)',
                border: isToday ? '2px solid var(--mantine-color-blue-6)' : '1px solid var(--mantine-color-default-border)',
                background: list.length
                  ? `color-mix(in srgb, var(--mantine-color-${STATE_COLOR[worst]}-5) 14%, var(--mantine-color-body))`
                  : 'var(--mantine-color-body)',
                opacity: cell.inMonth ? 1 : 0.45,
                cursor: list.length ? 'pointer' : 'default',
              }}
            >
              <Text size='xs' fw={isToday ? 800 : 500}>
                {cell.day}
              </Text>
              <Stack gap={2} mt={2}>
                {list.slice(0, 2).map((i) => (
                  <Badge key={i.id} size='xs' variant='filled' color={KIND_COLOR[i.kind] ?? 'gray'} fullWidth tt='none' radius='sm'>
                    {i.description}
                  </Badge>
                ))}
                {list.length > 2 ? (
                  <Text size='10px' c='dimmed'>
                    {`+${list.length - 2} más`}
                  </Text>
                ) : null}
              </Stack>
            </UnstyledButton>
          );
          if (!list.length) return <Box key={cell.iso}>{box}</Box>;
          return (
            <Popover
              key={cell.iso}
              opened={openDay === cell.iso}
              onChange={(o) => setOpenDay(o ? cell.iso : null)}
              width={280}
              withArrow
              shadow='md'
              zIndex={400}
            >
              <Popover.Target>{box}</Popover.Target>
              <Popover.Dropdown>
                <Stack gap={6}>
                  <Text size='sm' fw={700}>
                    {`Vencen el ${cell.day} de ${MONTH_NAMES[Number(cell.iso.slice(5, 7)) - 1].toLowerCase()}`}
                  </Text>
                  {list.map((i) => (
                    <Tooltip key={i.id} label='Abrir el registro' withArrow>
                      <UnstyledButton onClick={() => onOpen(i)}>
                        <Group gap={6} wrap='nowrap'>
                          <Badge size='xs' variant='light' color={KIND_COLOR[i.kind] ?? 'gray'}>
                            {kindLabel(i.kind)}
                          </Badge>
                          <Text size='sm' style={{ minWidth: 0 }} lineClamp={1}>
                            {i.description}
                          </Text>
                        </Group>
                        <Text size='xs' c='dimmed'>
                          {[i.company, i.provider].filter(Boolean).join(' · ')}
                        </Text>
                      </UnstyledButton>
                    </Tooltip>
                  ))}
                </Stack>
              </Popover.Dropdown>
            </Popover>
          );
        })}
      </Box>

      <Group gap='md' mt='xs'>
        {Object.entries(KIND_COLOR).map(([k, c]) => (
          <Group key={k} gap={4}>
            <Badge size='xs' variant='filled' color={c} circle>
              {' '}
            </Badge>
            <Text size='xs'>{kindLabel(k)}</Text>
          </Group>
        ))}
        <Text size='xs' c='dimmed'>
          Fondo del día: rojo vencido, naranja por vencer (30 días), verde vigente.
        </Text>
      </Group>
    </Paper>
  );
}
