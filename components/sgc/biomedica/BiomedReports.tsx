'use client';

import BiomedTable from './BiomedTable';
import { useState } from 'react';
import { ActionIcon, Alert, Badge, Button, Card, Group, Loader, SimpleGrid, Stack, Table, Text } from '@mantine/core';
import { IconChevronLeft, IconChevronRight, IconDownload } from '@tabler/icons-react';
import { useSgcFetch } from '../useSgcFetch';
import { ZONE_COLORS, type CommercialZone } from '../../../lib/biomedica/regions';
import type { CustomerDamage, ZonePartUse } from '../../../lib/biomedica/reports';

/**
 * BIOMEDICAL REPORTS (2026-12-15; CCAA meeting): spare parts used per commercial zone and damaged or missing pumps per
 * customer in a year (yearly report for Andrea Barragán, downloadable in Excel).
 */

const pesos = (n: number) => n.toLocaleString('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
const qty = (n: number) => n.toLocaleString('es-CO', { maximumFractionDigits: 2 });

export default function BiomedReports({ idCompany }: { idCompany: number }) {
  const [year, setYear] = useState(() => new Date().getFullYear());
  const parts = useSgcFetch<{ year: number; zones: ZonePartUse[]; withoutEquipment: number }>(`/api/biomedica/spare-parts/by-zone?company=${idCompany}&year=${year}`);
  const damage = useSgcFetch<{ year: number; customers: CustomerDamage[]; total: number }>(`/api/biomedica/inventario/damage-report?company=${idCompany}&year=${year}`);
  const loading = (
    <Group justify='center' my='md'>
      <Loader size='sm' />
    </Group>
  );
  return (
    <Stack gap='md' data-testid='biomed-reports'>
      <Group gap='xs'>
        <ActionIcon variant='default' aria-label='Año anterior' onClick={() => setYear((y) => y - 1)}>
          <IconChevronLeft size={16} />
        </ActionIcon>
        <Text fw={700}>{year}</Text>
        <ActionIcon variant='default' aria-label='Año siguiente' onClick={() => setYear((y) => y + 1)}>
          <IconChevronRight size={16} />
        </ActionIcon>
      </Group>
      <SimpleGrid cols={{ base: 1, lg: 2 }} spacing='md'>
        <Card withBorder radius='md'>
          <Text fw={700} mb={4}>
            Repuestos e insumos usados por zona
          </Text>
          <Text size='xs' c='dimmed' mb='sm'>
            Salidas del año ligadas a un equipo, según la zona comercial de la ciudad del equipo.
          </Text>
          {parts.error && <Alert color='orange'>{parts.error}</Alert>}
          {!parts.data && !parts.error && loading}
          {parts.data && parts.data.zones.length === 0 && <Alert color='gray'>No hay salidas ligadas a equipos en {year}.</Alert>}
          {parts.data?.zones.map((z) => (
            <Stack key={z.zone} gap={4} mb='sm'>
              <Group justify='space-between'>
                <Badge color={z.zone === 'Sin zona' ? 'gray' : ZONE_COLORS[z.zone as CommercialZone]} variant='light' size='lg'>
                  {z.zone}
                </Badge>
                <Text fw={700}>{qty(z.quantity)}</Text>
              </Group>
              <Table fz='sm' verticalSpacing={2}>
                <Table.Tbody>
                  {z.parts.slice(0, 10).map((p) => (
                    <Table.Tr key={p.id}>
                      <Table.Td>{p.code ? `${p.code} · ${p.name}` : p.name}</Table.Td>
                      <Table.Td ta='right'>{qty(p.quantity)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Stack>
          ))}
          {parts.data && parts.data.withoutEquipment > 0 && (
            <Text size='xs' c='dimmed'>
              {qty(parts.data.withoutEquipment)} unidad(es) salieron sin equipo: no se pueden ubicar en una zona.
            </Text>
          )}
        </Card>
        <Card withBorder radius='md'>
          <Group justify='space-between' mb={4}>
            <Text fw={700}>Equipos dañados y faltantes por cliente</Text>
            <Button
              size='xs'
              variant='light'
              leftSection={<IconDownload size={14} />}
              component='a'
              href={`/api/biomedica/inventario/damage-report?company=${idCompany}&year=${year}&format=xlsx`}
              data-testid='biomed-damage-xlsx'
            >
              Excel
            </Button>
          </Group>
          <Text size='xs' c='dimmed' mb='sm'>
            Marcados en el año, con el valor unitario con que se marcaron. Sirve para el reporte anual a la Dirección Técnica.
          </Text>
          {damage.error && <Alert color='orange'>{damage.error}</Alert>}
          {!damage.data && !damage.error && loading}
          {damage.data && damage.data.customers.length === 0 && <Alert color='gray'>No hay equipos dañados ni faltantes en {year}.</Alert>}
          {damage.data && damage.data.customers.length > 0 && (
            <BiomedTable
              id='damage-report'
              columns={[
                { key: 'customer', label: 'Cliente', width: 260 },
                { key: 'damaged', label: 'Dañados', width: 100, align: 'right' },
                { key: 'missing', label: 'Faltantes', width: 100, align: 'right' },
                { key: 'value', label: 'Valor', width: 150, align: 'right' },
              ]}
              fz='sm' verticalSpacing='xs'
            >
              <Table.Tbody>
                {damage.data.customers.map((c) => (
                  <Table.Tr key={c.customer}>
                    <Table.Td>{c.customer}</Table.Td>
                    <Table.Td ta='right'>{c.damaged}</Table.Td>
                    <Table.Td ta='right'>{c.missing}</Table.Td>
                    <Table.Td ta='right'>{pesos(c.value)}{c.withoutValue > 0 ? ' *' : ''}</Table.Td>
                  </Table.Tr>
                ))}
                <Table.Tr>
                  <Table.Td fw={700}>Total</Table.Td>
                  <Table.Td />
                  <Table.Td />
                  <Table.Td ta='right' fw={700}>
                    {pesos(damage.data.total)}
                  </Table.Td>
                </Table.Tr>
              </Table.Tbody>
            </BiomedTable>
          )}
          {damage.data?.customers.some((c) => c.withoutValue > 0) && (
            <Text size='xs' c='dimmed' mt={4}>
              * Hay equipos sin valor unitario al marcarlos.
            </Text>
          )}
        </Card>
      </SimpleGrid>
    </Stack>
  );
}
