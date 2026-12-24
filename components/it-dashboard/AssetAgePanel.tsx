'use client';

import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Box, Button, Group, Paper, ScrollArea, SimpleGrid, Skeleton, Stack, Text } from '@mantine/core';
import { IconAlertCircle, IconListDetails } from '@tabler/icons-react';
import type { ItAssetListItem } from '../../lib/it-dashboard/db';
import { AGE_BANDS, bogotaToday, summarizeByAge, type AgeBand } from '../../lib/it-dashboard/assetAge';
import { ActividadesSection } from '../dashboard/actividades/ActividadesUi';
import AssetListModal from './AssetListModal';
import { formatNumber } from './assetFormat';

/**
 * Hardware traffic light by age since purchase (2026-12-23): how many assets are in each
 * color and who has them. «Ver activos» opens the usual asset list with only that color.
 */
export default function AssetAgePanel({ query, companyName }: { query: string; companyName: string }) {
  const [assets, setAssets] = useState<ItAssetListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AgeBand | null>(null);
  const fullQuery = `${query ? `${query}&` : ''}full=1`;

  useEffect(() => {
    let cancelled = false;
    setAssets(null);
    setError(null);
    fetch(`/api/it-dashboard/assets?${fullQuery}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error ?? 'No se pudo cargar la antigüedad de los activos.');
        if (!cancelled) setAssets((json.assets ?? []) as ItAssetListItem[]);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
      });
    return () => {
      cancelled = true;
    };
  }, [fullQuery]);

  const summary = useMemo(() => (assets ? summarizeByAge(assets, bogotaToday()) : null), [assets]);
  const selectedLabel = AGE_BANDS.find((b) => b.value === selected)?.label ?? '';

  return (
    <ActividadesSection
      priority={1}
      title='Antigüedad de los activos'
      description={`${companyName} · años cumplidos desde la fecha de compra y a quién están asignados.`}
    >
      {error ? (
        <Alert icon={<IconAlertCircle size={18} />} color='red' variant='light'>
          {error}
        </Alert>
      ) : !summary || !assets ? (
        <Skeleton height={200} radius='md' />
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing='sm'>
          {AGE_BANDS.map((band) => {
            const s = summary.find((x) => x.band === band.value);
            const total = s?.total ?? 0;
            // «Sin fecha de compra» only takes space when there is something to fix.
            if (!s || (band.value === 'unknown' && total === 0)) return null;
            return (
              <Paper
                key={band.value}
                withBorder
                radius='md'
                p='sm'
                style={{ borderTop: `4px solid var(--mantine-color-${band.color}-6)`, background: `var(--mantine-color-${band.color}-light)` }}
              >
                <Stack gap='xs' h='100%'>
                  <Group gap='xs' wrap='nowrap'>
                    <Box
                      aria-hidden
                      style={{ width: 16, height: 16, flexShrink: 0, borderRadius: '50%', background: `var(--mantine-color-${band.color}-6)` }}
                    />
                    <Text size='sm' fw={600}>
                      {band.label}
                    </Text>
                  </Group>
                  <Group gap={6} align='baseline'>
                    <Text fw={800} fz={28} lh={1}>
                      {formatNumber(total)}
                    </Text>
                    <Text size='xs' c='dimmed'>
                      {`${total === 1 ? 'activo' : 'activos'}${assets.length ? ` · ${Math.round((total / assets.length) * 100)} %` : ''}`}
                    </Text>
                  </Group>
                  {total ? (
                    <>
                      <Text size='xs' fw={600}>
                        Asignados a
                      </Text>
                      <ScrollArea.Autosize mah={150} type='auto' offsetScrollbars>
                        <Stack gap={4}>
                          {s.users.map((u) => (
                            <Group key={u.name} justify='space-between' wrap='nowrap' gap='xs'>
                              <Text size='xs' lineClamp={1}>
                                {u.name}
                              </Text>
                              <Badge size='xs' variant='default' style={{ flexShrink: 0 }}>
                                {formatNumber(u.total)}
                              </Badge>
                            </Group>
                          ))}
                        </Stack>
                      </ScrollArea.Autosize>
                      <Button size='xs' variant='default' mt='auto' leftSection={<IconListDetails size={14} />} onClick={() => setSelected(band.value)}>
                        Ver activos
                      </Button>
                    </>
                  ) : null}
                </Stack>
              </Paper>
            );
          })}
        </SimpleGrid>
      )}
      <AssetListModal
        opened={selected != null}
        title={`${selectedLabel} · ${companyName}`}
        query={fullQuery}
        ageBandFilter={selected}
        onClose={() => setSelected(null)}
      />
    </ActividadesSection>
  );
}
