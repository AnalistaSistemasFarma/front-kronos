'use client';

import React, { useMemo } from 'react';
import { useComputedColorScheme } from '@mantine/core';
import {
  IconAlertTriangle,
  IconChecks,
  IconClockHour4,
  IconFingerprint,
  IconHourglassHigh,
  IconUserOff,
} from '@tabler/icons-react';
import { ChartContainer } from '../../../../components/dashboard/ChartContainer';
import { KpiTile, PanelCard, PanelSection, ToneChip, panelStyles as ps, seriesColor, type StatusTone } from '../../../../components/ui/panel/Panel';
import styles from './attendance.module.css';

/**
 * ATTENDANCE PILOT - summary dashboard built with the Panel kit (same look as the Monitor and Authorizations):
 * what happened in the period at a glance before going into the CronoSeg-identical reports.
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
const fmtHours = (min: number | null | undefined) => ((min ?? 0) / 60).toLocaleString('es-CO', { maximumFractionDigits: 0 });
const dayLabel = (iso: string) => `${DAY[new Date(`${iso}T12:00:00`).getDay()]} ${iso.slice(8, 10)}`;
const ageTone = (days: number): StatusTone => (days > 30 ? 'critical' : days > 7 ? 'warning' : 'ok');

export default function AttendanceDashboard({ data, onOpen }: { data: DashboardData; onOpen: (view: string) => void }) {
  const isDark = useComputedColorScheme('light', { getInitialValueInEffect: true }) === 'dark';
  const k = data.kpi;
  const decided = (k.approvedMinutes ?? 0) + (k.rejectedMinutes ?? 0);
  const periodOt = decided + (k.pendingMinutes ?? 0);
  const decidedPct = periodOt ? Math.round((decided / periodOt) * 100) : null;
  const maxClock = Math.max(1, ...data.byClock.map((c) => c.punches));

  const peopleChart = useMemo(
    () => ({
      data: {
        labels: data.daily.map((r) => dayLabel(r.d)),
        datasets: [
          {
            label: 'Personas que marcaron',
            data: data.daily.map((r) => r.people),
            backgroundColor: seriesColor(0, isDark),
            borderRadius: 8,
            maxBarThickness: 40,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
      },
    }),
    [data.daily, isDark],
  );

  const overtimeChart = useMemo(() => {
    const css = (name: string) =>
      typeof window === 'undefined' ? undefined : getComputedStyle(document.documentElement).getPropertyValue(name).trim() || undefined;
    return {
      data: {
        labels: data.overtimeDaily.map((r) => dayLabel(r.d)),
        datasets: [
          { label: 'Aprobadas', data: data.overtimeDaily.map((r) => r.approved / 60), backgroundColor: seriesColor(1, isDark), borderRadius: 6, maxBarThickness: 40 },
          { label: 'No aprobadas', data: data.overtimeDaily.map((r) => r.rejected / 60), backgroundColor: seriesColor(3, isDark), borderRadius: 6, maxBarThickness: 40 },
          { label: 'Pendientes', data: data.overtimeDaily.map((r) => r.pending / 60), backgroundColor: css('--pn-warning') ?? seriesColor(2, isDark), borderRadius: 6, maxBarThickness: 40 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom' as const } },
        scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true, title: { display: true, text: 'horas' } } },
      },
    };
  }, [data.overtimeDaily, isDark]);

  return (
    <div className={ps.stack}>
      <PanelSection title='Así va el periodo' hint='Toque un indicador de extras para ir a aprobarlas'>
        <div className={styles.kpiGrid}>
          <KpiTile icon={<IconFingerprint size={16} />} label='Marcaciones' value={fmtInt(k.punches)} foot={`${fmtInt(k.employeesPunching)} personas marcaron`} tone='info' />
          <KpiTile
            icon={<IconAlertTriangle size={16} />}
            label='Jornadas incompletas'
            value={fmtInt(k.incompleteDays)}
            foot='Sin entrada o sin salida: ese día queda en cero'
            tone={(k.incompleteDays ?? 0) > 0 ? 'warning' : 'ok'}
          />
          <KpiTile
            icon={<IconUserOff size={16} />}
            label='Activos sin marcar'
            value={fmtInt(k.activeWithoutPunches)}
            foot={`de ${fmtInt(k.activeEmployees)} activos (incluye quien no usa reloj)`}
            tone='idle'
          />
          <div className={styles.clickable} onClick={() => onOpen('overtime')} role='button' tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen('overtime')}>
            <KpiTile icon={<IconClockHour4 size={16} />} label='Extras del periodo' value={fmtHours(periodOt)} unit='h' foot={`${fmtInt(k.overtimeCount)} registros`} tone='info' />
          </div>
          <div className={styles.clickable} onClick={() => onOpen('overtime')} role='button' tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen('overtime')}>
            <KpiTile
              icon={<IconHourglassHigh size={16} />}
              label='Por aprobar (todo el año)'
              value={fmtHours(k.pendingAllTimeMinutes)}
              unit='h'
              foot={`${fmtInt(k.pendingAllTime)} extras · la más antigua de hace ${fmtInt(k.oldestPendingDays)} días`}
              tone={(k.pendingAllTime ?? 0) > 0 ? 'critical' : 'ok'}
            />
          </div>
          <KpiTile
            icon={<IconChecks size={16} />}
            label='Extras decididas del periodo'
            value={decidedPct === null ? '—' : String(decidedPct)}
            unit={decidedPct === null ? undefined : '%'}
            foot={`${fmtHours(k.approvedMinutes)} h aprobadas · ${fmtHours(k.rejectedMinutes)} h no aprobadas`}
            tone={decidedPct === null ? 'idle' : decidedPct >= 90 ? 'ok' : decidedPct >= 50 ? 'warning' : 'critical'}
          />
        </div>
      </PanelSection>

      <div className={styles.cardsGrid}>
        <PanelCard title='Personas que marcaron por día' description='Cuántas personas distintas pasaron por un reloj cada día.'>
          <ChartContainer type='bar' height={240} data={peopleChart.data} options={peopleChart.options} />
        </PanelCard>
        <PanelCard title='Horas extras por día' description='Aprobadas, no aprobadas y las que siguen esperando decisión.'>
          <ChartContainer type='bar' height={240} data={overtimeChart.data} options={overtimeChart.options} />
        </PanelCard>
      </div>

      <div className={`${styles.cardsGrid} ${styles.cardsGrid3}`}>
        <PanelCard title='Relojes' description='Marcaciones del periodo y la última recibida. Si un reloj no aparece, no envió nada.'>
          <div className={styles.list}>
            {data.byClock.map((c) => (
              <div key={c.clock} className={styles.listRow} style={{ display: 'block' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span className={styles.listMain}>Reloj {c.clock}</span>
                  <span className={styles.listValue}>{fmtInt(c.punches)}</span>
                </div>
                <div className={styles.listMeta}>{c.people} personas · última {c.lastPunch?.slice(5).replace('-', '/')}</div>
                <div className={styles.bar}>
                  <div className={styles.barFill} style={{ width: `${(c.punches / maxClock) * 100}%` }} />
                </div>
              </div>
            ))}
            {!data.byClock.length && <div className={styles.empty}>Sin marcaciones en el periodo</div>}
          </div>
        </PanelCard>

        <PanelCard title='Extras por aprobar' description='Dependencias con más horas esperando decisión y su antigüedad.'>
          <div className={styles.list}>
            {data.pendingByDependency.map((r) => (
              <div key={r.dependency} className={`${styles.listRow} ${styles.clickable}`} onClick={() => onOpen('overtime')}>
                <div style={{ minWidth: 0 }}>
                  <div className={styles.listMain}>{r.dependency}</div>
                  <div className={styles.listMeta}>{fmtInt(r.count)} extras</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className={styles.listValue}>{fmtHours(r.minutes)} h</span>
                  <ToneChip tone={ageTone(r.oldestDays)} label={`${r.oldestDays} d`} />
                </div>
              </div>
            ))}
            {!data.pendingByDependency.length && <div className={styles.empty}>Nada pendiente</div>}
          </div>
        </PanelCard>

        <PanelCard title='Más jornadas incompletas' description='Personas a las que les falta una entrada o una salida en el periodo.'>
          <div className={styles.list}>
            {data.incompleteByEmployee.map((r) => (
              <div key={r.identification} className={styles.listRow}>
                <span className={styles.listMain}>{r.fullName}</span>
                <span className={styles.listValue}>{r.days} {r.days === 1 ? 'día' : 'días'}</span>
              </div>
            ))}
            {!data.incompleteByEmployee.length && <div className={styles.empty}>Ninguna en el periodo</div>}
          </div>
        </PanelCard>
      </div>
    </div>
  );
}
