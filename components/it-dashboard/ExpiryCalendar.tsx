'use client';

import { useMemo, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  Paper,
  Popover,
  Stack,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { IconCalendarEvent, IconCheck, IconChevronLeft, IconChevronRight, IconMail, IconSend } from '@tabler/icons-react';
import {
  MONTH_NAMES,
  WEEKDAY_NAMES,
  groupByExpiration,
  monthGrid,
  shiftMonth,
} from '../../lib/it-dashboard/expiryCalendar';
import { expiryState, kindLabel, parseEmailList, isEmail, type SoftwareItem } from '../../lib/it-dashboard/software';

/** Color per software kind (keys are the stored values of it_software.kind). */
const KIND_COLOR: Record<string, string> = Object.fromEntries([
  ['software', 'blue'],
  ['certificado', 'grape'],
  ['dominio', 'teal'],
]);
const STATE_COLOR: Record<string, string> = { expired: 'red', soon: 'orange', ok: 'teal', none: 'gray' };

const todayIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });

/** «Notificar» form inside the day window: e-mails separated by commas. */
function NotifyForm({ items, onDone }: { items: SoftwareItem[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [recipients, setRecipients] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async () => {
    const list = parseEmailList(recipients);
    const bad = list.find((e) => !isEmail(e));
    if (!list.length) return setError('Escriba al menos un correo.');
    if (bad) return setError(`Correo no válido: ${bad}`);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/it-dashboard/software/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: items.map((i) => i.id), recipients: list }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudo enviar el correo.');
      setSent(`Correo enviado a ${json.sent} destinatario(s).`);
      setRecipients('');
      setOpen(false);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <Stack gap={4}>
        {sent ? (
          <Group gap={4} wrap='nowrap'>
            <IconCheck size={12} color='var(--mantine-color-teal-6)' />
            <Text size='xs' c='teal'>
              {sent}
            </Text>
          </Group>
        ) : null}
        <Group justify='flex-end'>
          <Button size='compact-xs' leftSection={<IconMail size={12} />} onClick={() => setOpen(true)}>
            Notificar
          </Button>
        </Group>
      </Stack>
    );
  }
  return (
    <Stack gap={6}>
      <TextInput
        size='xs'
        label='Destinatarios'
        placeholder='correo1@empresa.com, correo2@empresa.com'
        value={recipients}
        error={error}
        onChange={(e) => {
          setRecipients(e.currentTarget.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void send();
          }
        }}
        autoFocus
      />
      <Group justify='flex-end' gap={6}>
        <Button size='compact-xs' variant='default' onClick={() => setOpen(false)} disabled={busy}>
          Cancelar
        </Button>
        <Button size='compact-xs' leftSection={<IconSend size={12} />} onClick={() => void send()} loading={busy}>
          Enviar
        </Button>
      </Group>
    </Stack>
  );
}

/**
 * Compact month calendar (top-right of the Software window): days with an
 * expiring software, certificate or domain are colored; a click on the day
 * opens a small window with its renewals and a «Notificar» button.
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
    <Paper withBorder radius='md' p='xs'>
      <Group justify='space-between' mb={6} wrap='nowrap' gap={4}>
        <Group gap={4} wrap='nowrap'>
          <IconCalendarEvent size={16} />
          <Text size='sm' fw={700}>
            Vencimientos
          </Text>
        </Group>
        <Group gap={2} wrap='nowrap'>
          <ActionIcon size='sm' variant='subtle' aria-label='Mes anterior' onClick={() => go(-1)}>
            <IconChevronLeft size={16} />
          </ActionIcon>
          <Tooltip label='Volver al mes actual' withArrow>
            <UnstyledButton
              onClick={() => {
                setOpenDay(null);
                setView({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) });
              }}
            >
              <Text size='xs' fw={600} w={104} ta='center'>
                {`${MONTH_NAMES[view.month - 1]} ${view.year}`}
              </Text>
            </UnstyledButton>
          </Tooltip>
          <ActionIcon size='sm' variant='subtle' aria-label='Mes siguiente' onClick={() => go(1)}>
            <IconChevronRight size={16} />
          </ActionIcon>
        </Group>
      </Group>

      <Box style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
        {WEEKDAY_NAMES.map((d) => (
          <Text key={d} size='10px' c='dimmed' ta='center' fw={600}>
            {d.slice(0, 2)}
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
          const color = list.length ? `var(--mantine-color-${STATE_COLOR[worst]}-6)` : undefined;
          const box = (
            <UnstyledButton
              onClick={() => setOpenDay((cur) => (cur === cell.iso ? null : cell.iso))}
              aria-label={list.length ? `${cell.day}: ${list.length} vencimiento(s)` : String(cell.day)}
              style={{
                width: '100%',
                aspectRatio: '1 / 1',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 6,
                fontSize: 12,
                fontWeight: list.length || isToday ? 700 : 400,
                color: list.length ? '#fff' : undefined,
                background: color ?? 'transparent',
                outline: isToday ? '2px solid var(--mantine-color-blue-6)' : undefined,
                outlineOffset: -2,
                opacity: cell.inMonth ? 1 : 0.35,
              }}
            >
              {cell.day}
            </UnstyledButton>
          );
          return (
            <Popover
              key={cell.iso}
              opened={openDay === cell.iso}
              onChange={(o) => setOpenDay(o ? cell.iso : null)}
              width={290}
              withArrow
              shadow='md'
              position='bottom-end'
              zIndex={400}
            >
              <Popover.Target>{box}</Popover.Target>
              <Popover.Dropdown>
                <Stack gap={6}>
                  <Text size='sm' fw={700}>
                    {`Renovaciones del ${cell.day} de ${MONTH_NAMES[Number(cell.iso.slice(5, 7)) - 1].toLowerCase()}`}
                  </Text>
                  {list.length === 0 ? (
                    <Text size='xs' c='dimmed'>
                      No hay renovaciones este día.
                    </Text>
                  ) : (
                    <>
                      {list.map((i) => (
                        <UnstyledButton key={i.id} onClick={() => onOpen(i)}>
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
                      ))}
                      <NotifyForm items={list} onDone={() => undefined} />
                    </>
                  )}
                </Stack>
              </Popover.Dropdown>
            </Popover>
          );
        })}
      </Box>

      <Text size='10px' c='dimmed' mt={6}>
        {`${inMonth} en ${MONTH_NAMES[view.month - 1].toLowerCase()} · rojo vencido, naranja por vencer, verde vigente`}
      </Text>
    </Paper>
  );
}
