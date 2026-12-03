'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Box,
  Group,
  Paper,
  ScrollArea,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  ThemeIcon,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { IconActivity, IconRefresh } from '@tabler/icons-react';
import { nocKindLabel, worstStatus, type NocStatus } from '../../lib/it-dashboard/noc';
import type { NocOverviewItem } from '../../lib/it-dashboard/nocDb';

const COLOR: Record<string, string> = { green: 'teal', yellow: 'yellow', red: 'red', unknown: 'gray' };
const LABEL: Record<string, string> = { green: 'Operativo', yellow: 'Advertencia', red: 'Caído', unknown: 'Sin revisar' };
const REFRESH_MS = 60_000;

function formatTime(iso: string | null): string {
  if (!iso) return 'sin revisar';
  return new Intl.DateTimeFormat('es-CO', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Bogota' }).format(new Date(iso));
}

function StatusDot({ status, size = 12 }: { status: string; size?: number }) {
  const color = COLOR[status] ?? 'gray';
  return (
    <Box
      aria-label={LABEL[status] ?? status}
      style={{
        width: size,
        height: size,
        minWidth: size,
        borderRadius: '50%',
        background: `var(--mantine-color-${color}-6)`,
        boxShadow: status === 'red' ? `0 0 0 3px var(--mantine-color-red-2)` : undefined,
      }}
    />
  );
}

/**
 * «Panel de monitoreo» at the top of the main view (2026-12-01): services of
 * the «Servicios» module grouped by company, one small tile per service with
 * a green / yellow / red dot. Refreshes every minute.
 */
export default function NocOverviewPanel({
  companyId,
  onOpenCompany,
}: {
  companyId: number | null;
  /** Opens the «Servicios» window of a company. */
  onOpenCompany: (companyId: number) => void;
}) {
  const [items, setItems] = useState<NocOverviewItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/it-dashboard/noc?overview=1${companyId == null ? '' : `&company=${companyId}`}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudo cargar el monitoreo.');
      setItems((json.items ?? []) as NocOverviewItem[]);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo conectar con el servidor.');
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    setItems(null);
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const groups = useMemo(() => {
    const map = new Map<number, { companyId: number; company: string; items: NocOverviewItem[] }>();
    for (const i of items ?? []) {
      const g = map.get(i.companyId) ?? { companyId: i.companyId, company: i.company, items: [] };
      g.items.push(i);
      map.set(i.companyId, g);
    }
    return [...map.values()];
  }, [items]);

  const counts = (items ?? []).reduce<Record<string, number>>((acc, i) => ({ ...acc, [i.status]: (acc[i.status] ?? 0) + 1 }), {});
  const overall = worstStatus((items ?? []).map((i) => i.status as NocStatus));

  return (
    <Paper withBorder radius='md' p='md'>
      <Stack gap='sm'>
        <Group justify='space-between' wrap='wrap' gap='xs'>
          <Group gap='xs'>
            <ThemeIcon variant='light' radius='md' color={COLOR[overall]}>
              <IconActivity size={18} />
            </ThemeIcon>
            <Title order={5}>Panel de monitoreo</Title>
          </Group>
          <Group gap={6}>
            {(['green', 'yellow', 'red', 'unknown'] as const).map((s) =>
              counts[s] ? (
                <Badge key={s} variant='light' color={COLOR[s]} leftSection={<StatusDot status={s} size={8} />}>
                  {`${counts[s]} ${LABEL[s].toLowerCase()}`}
                </Badge>
              ) : null
            )}
            <Tooltip label='Actualizar' withArrow>
              <ActionIcon variant='subtle' aria-label='Actualizar monitoreo' loading={loading} onClick={() => void load()}>
                <IconRefresh size={16} />
              </ActionIcon>
            </Tooltip>
          </Group>
        </Group>

        {error ? (
          <Text size='sm' c='red'>
            {error}
          </Text>
        ) : !items ? (
          <Skeleton height={120} radius='md' />
        ) : groups.length === 0 ? (
          <Text size='sm' c='dimmed' ta='center' py='md'>
            {companyId == null
              ? 'Aún no hay servicios monitoreados. Elija una empresa y use el botón «Servicios» para agregarlos.'
              : 'Esta empresa aún no tiene servicios monitoreados. Agréguelos con el botón «Servicios».'}
          </Text>
        ) : (
          <ScrollArea.Autosize mah={360} type='auto' offsetScrollbars>
            <Stack gap='md'>
              {groups.map((g) => (
                <Stack key={g.companyId} gap={6}>
                  {companyId == null ? (
                    <Group gap='xs'>
                      <StatusDot status={worstStatus(g.items.map((i) => i.status as NocStatus))} size={10} />
                      <UnstyledButton onClick={() => onOpenCompany(g.companyId)}>
                        <Text size='sm' fw={700} td='underline' style={{ textUnderlineOffset: 3 }}>
                          {g.company}
                        </Text>
                      </UnstyledButton>
                      <Text size='xs' c='dimmed'>
                        {`${g.items.length} servicio${g.items.length === 1 ? '' : 's'}`}
                      </Text>
                    </Group>
                  ) : null}
                  <SimpleGrid cols={{ base: 2, sm: 3, lg: 4, xl: 6 }} spacing='xs' verticalSpacing='xs'>
                    {g.items.map((i) => (
                      <Tooltip
                        key={i.id}
                        withArrow
                        multiline
                        w={260}
                        label={`${nocKindLabel(i.kind)} · ${LABEL[i.status] ?? i.status}. ${i.detail}. Última revisión: ${formatTime(i.checkedAt)}`}
                      >
                        <UnstyledButton onClick={() => onOpenCompany(i.companyId)}>
                          <Paper
                            withBorder
                            radius='sm'
                            px='xs'
                            py={6}
                            style={{ borderColor: i.status === 'red' ? 'var(--mantine-color-red-4)' : undefined }}
                          >
                            <Group gap={8} wrap='nowrap'>
                              <StatusDot status={i.status} />
                              <Text size='xs' fw={600} lineClamp={1} style={{ minWidth: 0 }}>
                                {i.name}
                              </Text>
                            </Group>
                          </Paper>
                        </UnstyledButton>
                      </Tooltip>
                    ))}
                  </SimpleGrid>
                </Stack>
              ))}
            </Stack>
          </ScrollArea.Autosize>
        )}
      </Stack>
    </Paper>
  );
}
