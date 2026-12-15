'use client';

import { useMemo, useState } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, SimpleGrid, Stack, Table, Text } from '@mantine/core';
import { IconList, IconMapPin } from '@tabler/icons-react';
import { useSgcFetch } from '../useSgcFetch';
import { COLOMBIA_MAP } from '../../../lib/biomedica/colombiaMap';
import { COMMERCIAL_ZONES, DEPARTMENT_NAMES, ZONE_COLORS, departmentZone, type CommercialZone, type RegionSummary } from '../../../lib/biomedica/regions';
import { ETIQUETA_ESTADO } from '../../../lib/biomedica/inventario';

const STATUS_LABELS: Record<string, string> = ETIQUETA_ESTADO;

/**
 * REGIONS MAP (2026-12-15; CCAA meeting 2026-12-14). Colombia by department, colored by commercial zone and shaded
 * by the number of pumps. A click on a department or a zone shows its cities and opens the equipment list filtered there.
 */

export interface RegionFilter {
  label: string;
  cities: string[];
}

type Selection = { kind: 'department'; code: string } | { kind: 'zone'; zone: CommercialZone } | null;

export function regionCities(summary: RegionSummary, selection: NonNullable<Selection>): RegionFilter {
  const deps = summary.departments.filter((d) => (selection.kind === 'department' ? d.code === selection.code : d.zone === selection.zone));
  const label = selection.kind === 'department' ? (DEPARTMENT_NAMES[selection.code] ?? selection.code) : `Zona ${selection.zone}`;
  return { label, cities: deps.flatMap((d) => d.cities.map((c) => c.city)) };
}

export function useRegionSummary(idCompany: number, version = 0) {
  return useSgcFetch<RegionSummary>(`/api/biomedica/inventario/regions?company=${idCompany}&v=${version}`);
}

export default function BiomedRegionsMap({ idCompany, version, onShowEquipment }: { idCompany: number; version: number; onShowEquipment: (f: RegionFilter) => void }) {
  const data = useRegionSummary(idCompany, version);
  const [selection, setSelection] = useState<Selection>(null);
  const [hover, setHover] = useState<string | null>(null);
  const byCode = useMemo(() => new Map((data.data?.departments ?? []).map((d) => [d.code, d])), [data.data]);
  const max = Math.max(1, ...(data.data?.departments ?? []).map((d) => d.total));

  if (data.error) return <Alert color='orange'>{data.error}</Alert>;
  if (!data.data)
    return (
      <Group justify='center' my='xl'>
        <Loader />
      </Group>
    );
  const s = data.data;
  const selected = selection ? regionCities(s, selection) : null;
  const selectedDeps = selection ? s.departments.filter((d) => (selection.kind === 'department' ? d.code === selection.code : d.zone === selection.zone)) : [];
  const selectedTotal = selectedDeps.reduce((a, d) => a + d.total, 0);
  const byStatus: Record<string, number> = {};
  for (const d of selectedDeps) for (const [k, v] of Object.entries(d.byStatus)) byStatus[k] = (byStatus[k] ?? 0) + v;
  const hovered = hover ? byCode.get(hover) : null;
  const isSelected = (code: string) => (selection?.kind === 'department' ? selection.code === code : selection?.kind === 'zone' ? departmentZone(code) === selection.zone : false);

  return (
    <Stack gap='sm' data-testid='biomed-regions'>
      <Text size='sm' c='dimmed'>
        Equipos por departamento y zona comercial, según la ciudad de cada equipo. Haga clic en un departamento o en una zona para ver sus ciudades y abrir los equipos.
      </Text>
      <Group gap='xs'>
        {s.zones.map((z) => (
          <Badge
            key={z.zone}
            size='lg'
            color={ZONE_COLORS[z.zone]}
            variant={selection?.kind === 'zone' && selection.zone === z.zone ? 'filled' : 'light'}
            style={{ cursor: 'pointer' }}
            onClick={() => setSelection(selection?.kind === 'zone' && selection.zone === z.zone ? null : { kind: 'zone', zone: z.zone })}
            data-testid={`biomed-region-zone-${z.zone}`}
          >
            {z.zone} · {z.total.toLocaleString('es-CO')}
          </Badge>
        ))}
      </Group>
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing='md'>
        <Card withBorder radius='md' p='xs' style={{ position: 'relative' }}>
          <svg viewBox={`0 0 ${COLOMBIA_MAP.width} ${COLOMBIA_MAP.height}`} style={{ width: '100%', maxHeight: 620 }} role='img' aria-label='Mapa de Colombia por departamentos'>
            {COLOMBIA_MAP.departments.map((d) => {
              const info = byCode.get(d.code);
              const zone = departmentZone(d.code);
              const share = info ? 0.25 + 0.75 * Math.sqrt(info.total / max) : 0;
              return (
                <path
                  key={d.code}
                  d={d.d}
                  fill={info && zone ? ZONE_COLORS[zone] : '#e9ecef'}
                  fillOpacity={info ? share : 1}
                  stroke={isSelected(d.code) ? '#212529' : '#ffffff'}
                  strokeWidth={isSelected(d.code) ? 2 : 0.8}
                  style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHover(d.code)}
                  onMouseLeave={() => setHover((h) => (h === d.code ? null : h))}
                  onClick={() => setSelection(selection?.kind === 'department' && selection.code === d.code ? null : { kind: 'department', code: d.code })}
                  data-testid={`biomed-region-dep-${d.code}`}
                >
                  <title>{`${DEPARTMENT_NAMES[d.code] ?? d.name}: ${(info?.total ?? 0).toLocaleString('es-CO')} equipo(s)`}</title>
                </path>
              );
            })}
          </svg>
          {hover && (
            <Card withBorder shadow='sm' p='xs' style={{ position: 'absolute', top: 8, left: 8, pointerEvents: 'none' }}>
              <Text size='sm' fw={700}>
                {DEPARTMENT_NAMES[hover] ?? hover}
              </Text>
              <Text size='xs' c='dimmed'>
                {departmentZone(hover) ? `Zona ${departmentZone(hover)}` : 'Sin zona'} · {(hovered?.total ?? 0).toLocaleString('es-CO')} equipo(s)
              </Text>
            </Card>
          )}
        </Card>

        <Stack gap='sm'>
          {!selection || !selected ? (
            <Card withBorder radius='md'>
              <Text size='sm' fw={600} mb='xs'>
                Departamentos con equipos
              </Text>
              <Table verticalSpacing={4} fz='sm' highlightOnHover>
                <Table.Tbody>
                  {s.departments.map((d) => (
                    <Table.Tr key={d.code} style={{ cursor: 'pointer' }} onClick={() => setSelection({ kind: 'department', code: d.code })}>
                      <Table.Td>{d.name}</Table.Td>
                      <Table.Td>
                        {d.zone && (
                          <Badge size='sm' variant='light' color={ZONE_COLORS[d.zone]}>
                            {d.zone}
                          </Badge>
                        )}
                      </Table.Td>
                      <Table.Td ta='right'>{d.total.toLocaleString('es-CO')}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Card>
          ) : (
            <Card withBorder radius='md' data-testid='biomed-region-detail'>
              <Group justify='space-between' mb='xs'>
                <Group gap='xs'>
                  <IconMapPin size={18} />
                  <Text fw={700}>{selected.label}</Text>
                </Group>
                <Text fw={700}>{selectedTotal.toLocaleString('es-CO')} equipo(s)</Text>
              </Group>
              <Group gap={6} mb='sm'>
                {Object.entries(byStatus).map(([k, v]) => (
                  <Badge key={k} variant='light' color='gray'>
                    {STATUS_LABELS[k] ?? k} · {v.toLocaleString('es-CO')}
                  </Badge>
                ))}
              </Group>
              <Table verticalSpacing={4} fz='sm' highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Ciudad</Table.Th>
                    <Table.Th ta='right'>Equipos</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {selectedDeps
                    .flatMap((d) => d.cities)
                    .sort((a, b) => b.total - a.total)
                    .map((c) => (
                      <Table.Tr key={c.city} style={{ cursor: 'pointer' }} onClick={() => onShowEquipment({ label: c.city, cities: [c.city] })}>
                        <Table.Td>{c.city}</Table.Td>
                        <Table.Td ta='right'>{c.total.toLocaleString('es-CO')}</Table.Td>
                      </Table.Tr>
                    ))}
                </Table.Tbody>
              </Table>
              <Group justify='space-between' mt='sm'>
                <Button variant='default' size='xs' onClick={() => setSelection(null)}>
                  Ver todo el país
                </Button>
                <Button size='xs' leftSection={<IconList size={14} />} disabled={selected.cities.length === 0} onClick={() => onShowEquipment(selected)} data-testid='biomed-region-show'>
                  Ver equipos
                </Button>
              </Group>
            </Card>
          )}
          {(s.unknownCities.length > 0 || s.withoutCity > 0) && (
            <Alert color='yellow' title='Equipos fuera del mapa'>
              {s.withoutCity > 0 && <Text size='sm'>{s.withoutCity.toLocaleString('es-CO')} equipo(s) sin ciudad.</Text>}
              {s.unknownCities.length > 0 && (
                <Text size='sm'>
                  Ciudades sin departamento conocido: {s.unknownCities.map((c) => `${c.city} (${c.total})`).join(', ')}. Corrija la ciudad del equipo o pida agregarla.
                </Text>
              )}
            </Alert>
          )}
          <Text size='xs' c='dimmed'>
            Zonas comerciales: {COMMERCIAL_ZONES.join(', ')}. La zona de cada departamento es provisional hasta que Ingeniería biomédica la confirme.
          </Text>
        </Stack>
      </SimpleGrid>
    </Stack>
  );
}
