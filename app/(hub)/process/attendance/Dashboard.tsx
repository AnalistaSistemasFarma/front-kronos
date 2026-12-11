'use client';

import React from 'react';
import { Badge, Card, Group, Progress, SimpleGrid, Stack, Table, Text, ThemeIcon, Title } from '@mantine/core';
import { IconAlertTriangle, IconClockHour4, IconFingerprint, IconHourglass, IconUserOff, IconUsers } from '@tabler/icons-react';
import { Bar } from 'react-chartjs-2';
import '../../../../lib/charts/register';

/**
 * ATTENDANCE PILOT - summary dashboard: what happened in the period at a glance (punches, missing punches,
 * incomplete days and overtime waiting for approval), before going into the CronoSeg-identical reports.
 */

export interface DashboardData {
  kpi: Record<string, number | null>;
  daily: Array<{ d: string; punches: number; people: number }>;
  overtimeDaily: Array<{ d: string; approved: number; rejected: number; pending: number }>;
  byClock: Array<{ clock: string; punches: number; people: number; lastPunch: string }>;
  pendingByDependency: Array<{ dependency: string; count: number; minutes: number; oldestDays: number }>;
  incompleteByEmployee: Array<{ fullName: string; identification: string; days: number }>;
}

const DAY = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const fmtInt = (n: number | null | undefined) => (n ?? 0).toLocaleString('es-CO');
const hours = (min: number | null | undefined) => `${((min ?? 0) / 60).toLocaleString('es-CO', { maximumFractionDigits: 1 })} h`;
const dayLabel = (iso: string) => {
  const d = new Date(`${iso}T12:00:00`);
  return `${DAY[d.getDay()]} ${iso.slice(8, 10)}`;
};

function Kpi(props: { label: string; value: string; hint?: string; color: string; icon: React.ReactNode }) {
  return (
    <Card withBorder radius="md" padding="md">
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <div>
          <Text size="xs" c="dimmed" tt="uppercase" fw={600}>{props.label}</Text>
          <Text fz={28} fw={700} lh={1.2}>{props.value}</Text>
          {props.hint && <Text size="xs" c="dimmed">{props.hint}</Text>}
        </div>
        <ThemeIcon size={40} radius="md" variant="light" color={props.color}>{props.icon}</ThemeIcon>
      </Group>
    </Card>
  );
}

export default function AttendanceDashboard({ data, onOpen }: { data: DashboardData; onOpen: (tab: string) => void }) {
  const k = data.kpi;
  const active = k.activeEmployees ?? 0;
  const punching = k.employeesPunching ?? 0;
  const decided = (k.approvedMinutes ?? 0) + (k.rejectedMinutes ?? 0);
  const totalOt = decided + (k.pendingMinutes ?? 0);
  const maxClock = Math.max(1, ...data.byClock.map((c) => c.punches));

  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
        <Kpi label="Marcaciones" value={fmtInt(k.punches)} hint={`${fmtInt(punching)} personas marcaron`} color="blue" icon={<IconFingerprint size={22} />} />
        <Kpi
          label="Activos sin marcar"
          value={fmtInt(k.activeWithoutPunches)}
          hint={`de ${fmtInt(active)} empleados activos en CronoSeg`}
          color="gray"
          icon={<IconUserOff size={22} />}
        />
        <Kpi
          label="Jornadas incompletas"
          value={fmtInt(k.incompleteDays)}
          hint="Falta la entrada o la salida: ese día queda sin horas"
          color="orange"
          icon={<IconAlertTriangle size={22} />}
        />
        <Kpi label="Extras del periodo" value={hours(totalOt)} hint={`${fmtInt(k.overtimeCount)} registros`} color="indigo" icon={<IconClockHour4 size={22} />} />
        <Kpi
          label="Extras por aprobar (todo el año)"
          value={hours(k.pendingAllTimeMinutes)}
          hint={`${fmtInt(k.pendingAllTime)} extras · la más antigua de hace ${fmtInt(k.oldestPendingDays)} días`}
          color="red"
          icon={<IconHourglass size={22} />}
        />
        <Kpi
          label="Decisión de extras del periodo"
          value={totalOt ? `${Math.round((decided / totalOt) * 100)} %` : '—'}
          hint={`Aprobadas ${hours(k.approvedMinutes)} · No aprobadas ${hours(k.rejectedMinutes)} · Pendientes ${hours(k.pendingMinutes)}`}
          color="green"
          icon={<IconUsers size={22} />}
        />
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
        <Card withBorder radius="md" padding="md">
          <Title order={5} mb="xs">Marcaciones por día</Title>
          <div style={{ height: 240 }}>
            <Bar
              data={{
                labels: data.daily.map((r) => dayLabel(r.d)),
                datasets: [{ label: 'Personas que marcaron', data: data.daily.map((r) => r.people), backgroundColor: '#1a3c6e' }],
              }}
              options={{ maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }}
            />
          </div>
        </Card>
        <Card withBorder radius="md" padding="md">
          <Title order={5} mb="xs">Horas extras por día</Title>
          <div style={{ height: 240 }}>
            <Bar
              data={{
                labels: data.overtimeDaily.map((r) => dayLabel(r.d)),
                datasets: [
                  { label: 'Aprobadas', data: data.overtimeDaily.map((r) => r.approved / 60), backgroundColor: '#1f7a4d' },
                  { label: 'No aprobadas', data: data.overtimeDaily.map((r) => r.rejected / 60), backgroundColor: '#b3261e' },
                  { label: 'Pendientes', data: data.overtimeDaily.map((r) => r.pending / 60), backgroundColor: '#b07300' },
                ],
              }}
              options={{
                maintainAspectRatio: false,
                plugins: { legend: { position: 'bottom' } },
                scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true, title: { display: true, text: 'horas' } } },
              }}
            />
          </div>
        </Card>
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, lg: 3 }} spacing="md">
        <Card withBorder radius="md" padding="md">
          <Group justify="space-between" mb="xs">
            <Title order={5}>Relojes</Title>
            <Text size="xs" c="dimmed">marcaciones del periodo</Text>
          </Group>
          <Stack gap={10}>
            {data.byClock.map((c) => (
              <div key={c.clock}>
                <Group justify="space-between" gap={4}>
                  <Text size="sm" fw={600}>Reloj {c.clock}</Text>
                  <Text size="xs" c="dimmed">{fmtInt(c.punches)} · {c.people} personas · última {c.lastPunch?.slice(5)}</Text>
                </Group>
                <Progress value={(c.punches / maxClock) * 100} color="blue" size="sm" />
              </div>
            ))}
            {!data.byClock.length && <Text size="sm" c="dimmed">Sin marcaciones en el periodo</Text>}
          </Stack>
        </Card>

        <Card withBorder radius="md" padding="md" style={{ cursor: 'pointer' }} onClick={() => onOpen('overtime')}>
          <Group justify="space-between" mb="xs">
            <Title order={5}>Extras por aprobar</Title>
            <Badge color="red" variant="light">por dependencia</Badge>
          </Group>
          <Table fz="xs" verticalSpacing={4}>
            <Table.Tbody>
              {data.pendingByDependency.map((r) => (
                <Table.Tr key={r.dependency}>
                  <Table.Td>{r.dependency}</Table.Td>
                  <Table.Td ta="right">{fmtInt(r.count)}</Table.Td>
                  <Table.Td ta="right" fw={600}>{hours(r.minutes)}</Table.Td>
                  <Table.Td ta="right">
                    <Badge size="xs" color={r.oldestDays > 30 ? 'red' : r.oldestDays > 7 ? 'orange' : 'gray'} variant="light">{r.oldestDays} d</Badge>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Text size="xs" c="dimmed" mt={6}>Clic para ir a la aprobación</Text>
        </Card>

        <Card withBorder radius="md" padding="md">
          <Group justify="space-between" mb="xs">
            <Title order={5}>Más jornadas incompletas</Title>
            <Badge color="orange" variant="light">a corregir</Badge>
          </Group>
          <Table fz="xs" verticalSpacing={4}>
            <Table.Tbody>
              {data.incompleteByEmployee.map((r) => (
                <Table.Tr key={r.identification}>
                  <Table.Td>{r.fullName}</Table.Td>
                  <Table.Td ta="right" fw={600}>{r.days} días</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {!data.incompleteByEmployee.length && <Text size="sm" c="dimmed">Ninguna en el periodo</Text>}
        </Card>
      </SimpleGrid>
    </Stack>
  );
}
