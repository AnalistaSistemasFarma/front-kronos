'use client';

import { useMemo } from 'react';
import { Bar, Doughnut } from 'react-chartjs-2';
import { Badge, Card, Group, Paper, Progress, SimpleGrid, Stack, Text, UnstyledButton } from '@mantine/core';
import '../../lib/charts/register';
import { CASE_STATUSES, CLASSIFICATIONS } from '../../lib/pharmacovigilance/cases';

/**
 * Pharmacovigilance dashboard (2026-12-16): cases per status (clickable filters), reports
 * per month, status distribution, classification, companies and closing times.
 */

export type PharmacovigilanceDashboardData = {
  byStatus: Record<string, number>;
  byClassification: Record<string, number>;
  byMonth: { month: string; count: number }[];
  byCompany: { company: string; count: number }[];
  reportedSerious: number;
  avgDaysToClose: number | null;
  oldestOpenDays: number;
};

/** Chart colors per status (Mantine palette, readable in light and dark). */
const STATUS_HEX: Record<string, string> = {
  received: '#228be6',
  in_review: '#15aabf',
  info_requested: '#fab005',
  investigating: '#be4bdb',
  sent_to_manufacturer: '#fd7e14',
  closed_valid: '#12b886',
  closed_invalid: '#868e96',
};

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function monthLabel(key: string): string {
  const [y, mo] = key.split('-');
  return `${MONTHS[Number(mo) - 1] ?? mo} ${y.slice(2)}`;
}

export function PharmacovigilanceDashboard({
  data,
  total,
  activeStatus,
  onSelectStatus,
}: {
  data: PharmacovigilanceDashboardData;
  total: number;
  activeStatus: string | null;
  onSelectStatus: (key: string | null) => void;
}) {
  const monthChart = useMemo(
    () => ({
      labels: data.byMonth.map((m) => monthLabel(m.month)),
      datasets: [{ label: 'Reportes recibidos', data: data.byMonth.map((m) => m.count), backgroundColor: '#20c997', borderRadius: 6 }],
    }),
    [data.byMonth]
  );
  const statusChart = useMemo(
    () => ({
      labels: CASE_STATUSES.map((s) => s.label),
      datasets: [
        {
          data: CASE_STATUSES.map((s) => data.byStatus[s.key] ?? 0),
          backgroundColor: CASE_STATUSES.map((s) => STATUS_HEX[s.key]),
          borderWidth: 0,
        },
      ],
    }),
    [data.byStatus]
  );

  return (
    <Stack gap='md' mt='md'>
      <Card shadow='sm' radius='md' withBorder p='md'>
        <Group justify='space-between' mb='xs'>
          <Text fw={700}>Casos por estado</Text>
          {activeStatus && (
            <UnstyledButton onClick={() => onSelectStatus(null)}>
              <Text size='xs' c='dimmed' td='underline'>
                Quitar filtro de estado
              </Text>
            </UnstyledButton>
          )}
        </Group>
        <SimpleGrid cols={{ base: 2, sm: 4, lg: 7 }} spacing='xs'>
          {CASE_STATUSES.map((s) => {
            const count = data.byStatus[s.key] ?? 0;
            const active = activeStatus === s.key;
            return (
              <UnstyledButton key={s.key} onClick={() => onSelectStatus(active ? null : s.key)} aria-pressed={active} aria-label={`Filtrar por ${s.label}`}>
                <Paper
                  withBorder
                  radius='md'
                  p='sm'
                  style={{
                    borderColor: active ? STATUS_HEX[s.key] : undefined,
                    borderWidth: active ? 2 : undefined,
                    borderLeft: `4px solid ${STATUS_HEX[s.key]}`,
                  }}
                >
                  <Text size='xs' c='dimmed' lineClamp={2} mih={32}>
                    {s.label}
                  </Text>
                  <Text fz={24} fw={700}>
                    {count}
                  </Text>
                  <Progress value={total ? (count / total) * 100 : 0} color={s.color} size='xs' mt={4} />
                </Paper>
              </UnstyledButton>
            );
          })}
        </SimpleGrid>
      </Card>

      <SimpleGrid cols={{ base: 1, md: 3 }}>
        <Card shadow='sm' radius='md' withBorder p='md' style={{ gridColumn: 'span 2' }}>
          <Text fw={700} mb='xs'>
            Reportes recibidos por mes
          </Text>
          <div style={{ height: 220 }}>
            <Bar
              data={monthChart}
              options={{ maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } }}
            />
          </div>
        </Card>
        <Card shadow='sm' radius='md' withBorder p='md'>
          <Text fw={700} mb='xs'>
            Distribución por estado
          </Text>
          <div style={{ height: 220 }}>
            {total > 0 ? (
              <Doughnut data={statusChart} options={{ maintainAspectRatio: false, plugins: { legend: { display: false } }, cutout: '62%' }} />
            ) : (
              <Text size='sm' c='dimmed' ta='center' pt='xl'>
                Sin reportes todavía.
              </Text>
            )}
          </div>
        </Card>
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, md: 3 }}>
        <Card shadow='sm' radius='md' withBorder p='md'>
          <Text fw={700} mb='xs'>
            Clasificación del caso
          </Text>
          <Stack gap={8}>
            {CLASSIFICATIONS.map((c) => {
              const count = data.byClassification[c.key] ?? 0;
              return (
                <div key={c.key}>
                  <Group justify='space-between'>
                    <Badge color={c.color} variant='light'>
                      {c.label}
                    </Badge>
                    <Text size='sm' fw={600}>
                      {count}
                    </Text>
                  </Group>
                  <Progress value={total ? (count / total) * 100 : 0} color={c.color} size='sm' mt={4} />
                </div>
              );
            })}
            <Text size='xs' c='dimmed'>
              El reportante marcó evento serio en {data.reportedSerious} reporte(s). La clasificación final la hace Farmacovigilancia.
            </Text>
          </Stack>
        </Card>
        <Card shadow='sm' radius='md' withBorder p='md'>
          <Text fw={700} mb='xs'>
            Reportes por empresa
          </Text>
          <Stack gap={8}>
            {data.byCompany.length === 0 && (
              <Text size='sm' c='dimmed'>
                Sin reportes.
              </Text>
            )}
            {data.byCompany.map((c) => (
              <div key={c.company}>
                <Group justify='space-between'>
                  <Text size='sm'>{c.company}</Text>
                  <Text size='sm' fw={600}>
                    {c.count}
                  </Text>
                </Group>
                <Progress value={total ? (c.count / total) * 100 : 0} color='teal' size='sm' mt={4} />
              </div>
            ))}
          </Stack>
        </Card>
        <Card shadow='sm' radius='md' withBorder p='md'>
          <Text fw={700} mb='xs'>
            Tiempos de atención
          </Text>
          <Stack gap='sm'>
            <div>
              <Text size='xs' c='dimmed'>
                Promedio de días hasta el cierre
              </Text>
              <Text fz={26} fw={700}>
                {data.avgDaysToClose ?? '—'}
              </Text>
            </div>
            <div>
              <Text size='xs' c='dimmed'>
                Caso abierto más antiguo (días)
              </Text>
              <Text fz={26} fw={700} c={data.oldestOpenDays > 30 ? 'red' : undefined}>
                {data.oldestOpenDays}
              </Text>
            </div>
          </Stack>
        </Card>
      </SimpleGrid>
    </Stack>
  );
}
