'use client';

import { useMemo } from 'react';
import { SimpleGrid } from '@mantine/core';
import {
  IconAlertTriangle,
  IconCalendarDue,
  IconCircleCheck,
  IconCircleOff,
  IconListDetails,
} from '@tabler/icons-react';
import type { ChartData, ChartOptions } from 'chart.js';
import { ChartBox } from '../../../../components/charts/ChartBox';
import { KpiTile, PanelCard, panelStyles as ps, seriesColor } from '../../../../components/ui/panel/Panel';
import { useTheme } from '../../../../components/providers';
import { EXPIRING_DAYS, chartSummary, countByFilter, type SummaryRecord } from '../../../../lib/health-records/summary';

/** Status colors are fixed (they do not follow the user's palette): green active, gray inactive. */
const STATUS_COLORS = {
  light: { active: '#1baf7a', inactive: '#8e9aab', unknown: '#eda100' },
  dark: { active: '#199e70', inactive: '#6b7890', unknown: '#c98500' },
};

const fmt = (n: number) => n.toLocaleString('es-CO');

/**
 * «Ver en gráfica» of the health records: the general picture of what the table shows
 * (same company and search), loaded only when the person opens it.
 */
export default function HealthRecordsCharts({ records }: { records: SummaryRecord[] }) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const colors = isDark ? STATUS_COLORS.dark : STATUS_COLORS.light;
  const summary = useMemo(() => chartSummary(records), [records]);
  const counts = useMemo(() => countByFilter(records), [records]);
  const pct = (n: number) => (summary.total ? `${Math.round((n / summary.total) * 100)} % del total` : '—');

  const statusData: ChartData<'doughnut'> = {
    labels: ['Activos', 'Inactivos', 'Sin estado'],
    datasets: [
      {
        data: [summary.byState.active, summary.byState.inactive, summary.byState.unknown],
        backgroundColor: [colors.active, colors.inactive, colors.unknown],
        borderWidth: 0,
      },
    ],
  };
  const statusOptions: ChartOptions<'doughnut'> = {
    cutout: '64%',
    plugins: { legend: { position: 'bottom' } },
  };

  const companies = summary.byCompany;
  const companyData: ChartData<'bar'> = {
    labels: companies.map((c) => c.company),
    datasets: [
      { label: 'Activos', data: companies.map((c) => c.active), backgroundColor: colors.active, borderRadius: 6 },
      { label: 'Inactivos', data: companies.map((c) => c.inactive), backgroundColor: colors.inactive, borderRadius: 6 },
      { label: 'Sin estado', data: companies.map((c) => c.unknown), backgroundColor: colors.unknown, borderRadius: 6 },
    ],
  };
  const stackedBar: ChartOptions<'bar'> = {
    indexAxis: 'y',
    scales: { x: { stacked: true, beginAtZero: true, ticks: { precision: 0 } }, y: { stacked: true } },
    plugins: { legend: { position: 'bottom' } },
  };

  const expiryData: ChartData<'bar'> = {
    labels: summary.expiryByMonth.map((m) => m.label),
    datasets: [
      {
        label: 'Registros que vencen',
        data: summary.expiryByMonth.map((m) => m.count),
        backgroundColor: summary.expiryByMonth.map((_, i) => (i < 3 ? colors.unknown : seriesColor(0, isDark))),
        borderRadius: 6,
      },
    ],
  };
  const expiryOptions: ChartOptions<'bar'> = {
    // Every axis is declared so the theme colors its labels (an axis left out keeps the default dark gray).
    scales: { x: {}, y: { beginAtZero: true, ticks: { precision: 0 } } },
    plugins: { legend: { display: false } },
  };

  const countryData: ChartData<'bar'> = {
    labels: summary.byCountry.map((c) => c.country),
    datasets: [
      {
        label: 'Registros',
        data: summary.byCountry.map((c) => c.count),
        backgroundColor: summary.byCountry.map((_, i) => seriesColor(i, isDark)),
        borderRadius: 6,
      },
    ],
  };
  const countryOptions: ChartOptions<'bar'> = {
    indexAxis: 'y',
    scales: { x: { beginAtZero: true, ticks: { precision: 0 } }, y: {} },
    plugins: { legend: { display: false } },
  };

  const key = `${summary.total}-${summary.byState.active}`;

  return (
    <div className={ps.root} style={{ background: 'transparent' }}>
      <SimpleGrid cols={{ base: 2, md: 5 }} spacing='sm'>
        <KpiTile icon={<IconListDetails size={16} />} label='Total' value={fmt(summary.total)} tone='info' />
        <KpiTile icon={<IconCircleCheck size={16} />} label='Activos' value={fmt(counts.active)} tone='ok' foot={pct(counts.active)} />
        <KpiTile icon={<IconCircleOff size={16} />} label='Inactivos' value={fmt(counts.inactive)} tone='idle' foot={pct(counts.inactive)} />
        <KpiTile
          icon={<IconCalendarDue size={16} />}
          label='Por vencer'
          value={fmt(counts.expiring)}
          tone='warning'
          foot={`En los próximos ${EXPIRING_DAYS} días`}
        />
        <KpiTile icon={<IconAlertTriangle size={16} />} label='Vencidos' value={fmt(counts.expired)} tone='critical' />
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing='md' mt='md'>
        <PanelCard title='Estado de comercialización' description='Cuántos registros están activos y cuántos no.'>
          <ChartBox type='doughnut' data={statusData} options={statusOptions} height={260} entranceKey={`s-${key}`} />
        </PanelCard>
        <PanelCard title='Por empresa' description='Activos e inactivos de cada empresa.'>
          <ChartBox
            type='bar'
            data={companyData}
            options={stackedBar}
            height={Math.max(220, companies.length * 44 + 80)}
            entranceKey={`c-${key}`}
          />
        </PanelCard>
        <PanelCard
          title='Vencimientos de los próximos 12 meses'
          description={`En naranja, los próximos 3 meses. Ya vencidos: ${fmt(summary.expired)} · sin fecha: ${fmt(summary.withoutExpiry)}.`}
        >
          <ChartBox type='bar' data={expiryData} options={expiryOptions} height={260} entranceKey={`v-${key}`} />
        </PanelCard>
        <PanelCard title='Por país' description='Los países con más registros.'>
          <ChartBox
            type='bar'
            data={countryData}
            options={countryOptions}
            height={Math.max(220, summary.byCountry.length * 32 + 60)}
            entranceKey={`p-${key}`}
          />
        </PanelCard>
      </SimpleGrid>
    </div>
  );
}
