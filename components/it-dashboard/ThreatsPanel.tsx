'use client';

import { useCallback, useEffect, useState } from 'react';
import { ActionIcon, Badge, Group, Paper, ScrollArea, Skeleton, Stack, Text, ThemeIcon, Tooltip, UnstyledButton } from '@mantine/core';
import { IconRefresh, IconShieldExclamation } from '@tabler/icons-react';
import type { ThreatFeed, ThreatItem } from '../../lib/it-dashboard/threats';
import { formatDate } from './assetFormat';
import ThreatAnalysisModal from './ThreatAnalysisModal';

const REFRESH_MS = 15 * 60 * 1000;

/**
 * Small «Alertas de ciberseguridad» panel (2026-12-10): latest vulnerabilities
 * actively exploited in attacks worldwide (CISA KEV), refreshed every 15 minutes.
 * A click on an alert opens its impact on each company (2026-12-22).
 */
export default function ThreatsPanel() {
  const [feed, setFeed] = useState<ThreatFeed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<ThreatItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/it-dashboard/threats', { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudo consultar la fuente de alertas.');
      setFeed(json.feed as ThreatFeed);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo conectar.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(t);
  }, [load]);

  return (
    <Paper withBorder radius='md' p='sm' h='100%'>
      <Stack gap={6} h='100%'>
        <Group justify='space-between' wrap='nowrap'>
          <Group gap={6} wrap='nowrap'>
            <ThemeIcon variant='light' color='red' size='md' radius='md'>
              <IconShieldExclamation size={16} />
            </ThemeIcon>
            <Text fw={700} size='sm'>
              Alertas de ciberseguridad
            </Text>
          </Group>
          <Tooltip label='Actualizar' withArrow>
            <ActionIcon size='sm' variant='subtle' loading={loading} aria-label='Actualizar alertas' onClick={() => void load()}>
              <IconRefresh size={14} />
            </ActionIcon>
          </Tooltip>
        </Group>
        {error && !feed ? (
          <Text size='xs' c='red'>
            {error}
          </Text>
        ) : !feed ? (
          <Skeleton height={140} />
        ) : (
          <>
            <Group gap={6}>
              <Badge size='sm' color='red' variant='light'>{`${feed.last7Days} nuevas en 7 días`}</Badge>
              <Badge size='sm' color='orange' variant='light'>{`${feed.ransomwareLast30Days} con ransomware (30 días)`}</Badge>
            </Group>
            <ScrollArea.Autosize mah={210} type='auto'>
              <Stack gap={6}>
                {feed.items.map((t) => (
                  <Tooltip key={t.cve} label={t.description} multiline w={320} withArrow openDelay={300}>
                    <UnstyledButton w='100%' onClick={() => setSelected(t)} aria-label={`Analizar ${t.cve}`}>
                      <Group gap={6} wrap='nowrap'>
                        <Text size='xs' fw={700} c='blue' td='underline'>
                          {t.cve}
                        </Text>
                        {t.ransomware ? (
                          <Badge size='xs' color='red' variant='filled'>
                            Ransomware
                          </Badge>
                        ) : null}
                        <Text size='10px' c='dimmed' ml='auto'>
                          {formatDate(t.dateAdded)}
                        </Text>
                      </Group>
                      <Text size='xs' lineClamp={1}>{`${t.vendor} ${t.product} · ${t.name}`}</Text>
                    </UnstyledButton>
                  </Tooltip>
                ))}
              </Stack>
            </ScrollArea.Autosize>
            <Text size='10px' c='dimmed' mt='auto'>
              {`Fuente: ${feed.source}. Vulnerabilidades explotadas activamente en ataques a nivel mundial. Haga clic en una alerta para ver si afecta a las empresas.`}
            </Text>
          </>
        )}
      </Stack>
      <ThreatAnalysisModal threat={selected} onClose={() => setSelected(null)} />
    </Paper>
  );
}
