'use client';

import {
  IconAlertTriangle,
  IconBuilding,
  IconCalendarStats,
  IconCircleCheck,
  IconClockHour4,
  IconFlag,
} from '@tabler/icons-react';
import { StatFilterTile } from '../request-general/list/RequestListUi';
import requestListStyles from '../request-general/list/requestList.module.css';
import {
  PanelCard,
  PanelSection,
  ToneChip,
  panelStyles as ps,
  type StatusTone,
} from '../ui/panel/Panel';
import { CASE_STATUSES, CLASSIFICATIONS } from '../../lib/pharmacovigilance/cases';

/**
 * Pharmacovigilance overview — same Mac/iOS panel language as Mis solicitudes
 * (StatFilterTile + PanelSection/PanelCard). No Chart.js: compact tiles and bars.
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

const STATUS_TONE: Record<string, StatusTone | 'violet'> = {
  received: 'info',
  in_review: 'info',
  info_requested: 'warning',
  investigating: 'violet',
  sent_to_manufacturer: 'warning',
  closed_valid: 'ok',
  closed_invalid: 'idle',
};

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function monthLabel(key: string): string {
  const [y, mo] = key.split('-');
  return `${MONTHS[Number(mo) - 1] ?? mo} ${y.slice(2)}`;
}

function classTone(key: string): StatusTone {
  if (key === 'serious') return 'critical';
  if (key === 'non_serious') return 'ok';
  return 'idle';
}

function Bar({ value, max, color }: { value: number; max: number; color: string }) {
  const width = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <span
      role='progressbar'
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={max}
      style={{
        height: 6,
        borderRadius: 999,
        background: 'var(--pn-fill)',
        overflow: 'hidden',
        display: 'block',
        marginTop: 6,
      }}
    >
      <span
        style={{
          display: 'block',
          height: '100%',
          width: `${width}%`,
          borderRadius: 999,
          background: color,
        }}
      />
    </span>
  );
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
  const maxMonth = Math.max(1, ...data.byMonth.map((m) => m.count));
  const maxCompany = Math.max(1, ...data.byCompany.map((c) => c.count));
  const recentMonths = data.byMonth.slice(-6);

  return (
    <div style={{ marginTop: 8 }}>
      <PanelSection
        title='Casos por estado'
        hint={
          activeStatus ? (
            <button
              type='button'
              onClick={() => onSelectStatus(null)}
              style={{
                appearance: 'none',
                border: 0,
                background: 'transparent',
                color: 'var(--pn-info-ink)',
                font: 'inherit',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
                textDecoration: 'underline',
                padding: 0,
              }}
            >
              Quitar filtro de estado
            </button>
          ) : (
            'Toque un estado para filtrar la lista'
          )
        }
      >
        <div className={requestListStyles.statGrid}>
          {CASE_STATUSES.map((s) => {
            const count = data.byStatus[s.key] ?? 0;
            const active = activeStatus === s.key;
            return (
              <StatFilterTile
                key={s.key}
                icon={
                  s.closed ? (
                    <IconCircleCheck size={20} />
                  ) : s.key === 'info_requested' ? (
                    <IconAlertTriangle size={20} />
                  ) : (
                    <IconFlag size={20} />
                  )
                }
                label={s.label}
                value={count}
                tone={STATUS_TONE[s.key] ?? 'idle'}
                active={active}
                onClick={() => onSelectStatus(active ? null : s.key)}
                ariaLabel={`Filtrar por ${s.label}`}
              />
            );
          })}
        </div>
      </PanelSection>

      <PanelSection title='Resumen del caso' hint='Clasificación, empresas y tiempos'>
        <div className={ps.grid2}>
          <PanelCard
            title='Clasificación'
            description={`El reportante marcó serio en ${data.reportedSerious} reporte(s). La clasificación final la hace Farmacovigilancia.`}
          >
            <div className={ps.list}>
              {CLASSIFICATIONS.map((c) => {
                const count = data.byClassification[c.key] ?? 0;
                const pct = total ? Math.round((count / total) * 100) : 0;
                return (
                  <div key={c.key} className={ps.listRow} style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 12, alignItems: 'center' }}>
                    <ToneChip tone={classTone(c.key)} label={c.label} />
                    <span className={ps.rowMetric}>
                      {count}
                      <span className={ps.rowMetricSub} style={{ display: 'block' }}>
                        {pct}%
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          </PanelCard>

          <PanelCard title='Por empresa' description='Reportes en el alcance actual'>
            {data.byCompany.length === 0 ? (
              <p className={ps.cardHint} style={{ margin: 0 }}>
                Sin reportes.
              </p>
            ) : (
              <div className={ps.list}>
                {data.byCompany.map((c) => (
                  <div key={c.company} className={ps.listRow}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 12, alignItems: 'center' }}>
                      <span className={ps.rowTitle} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <IconBuilding size={14} stroke={2} aria-hidden />
                        {c.company}
                      </span>
                      <span className={ps.rowMetric}>{c.count}</span>
                    </div>
                    <Bar value={c.count} max={maxCompany} color='var(--pn-info)' />
                  </div>
                ))}
              </div>
            )}
          </PanelCard>
        </div>

        <div className={ps.grid2} style={{ marginTop: 16 }}>
          <PanelCard title='Tiempos de atención'>
            <div className={ps.list}>
              <div className={ps.listRow} style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 12, alignItems: 'center' }}>
                <span className={ps.rowTitle} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <IconClockHour4 size={14} aria-hidden />
                  Promedio hasta el cierre
                </span>
                <span className={ps.rowMetric}>{data.avgDaysToClose ?? '—'} días</span>
              </div>
              <div className={ps.listRow} style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 12, alignItems: 'center' }}>
                <span className={ps.rowTitle} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <IconAlertTriangle size={14} aria-hidden />
                  Abierto más antiguo
                </span>
                <span className={ps.rowMetric} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  {data.oldestOpenDays} días
                  {data.oldestOpenDays > 30 ? <ToneChip tone='critical' label='Revisar' /> : null}
                </span>
              </div>
            </div>
          </PanelCard>

          <PanelCard title='Recibidos recientes' description='Últimos 6 meses del alcance actual'>
            {recentMonths.length === 0 || recentMonths.every((m) => m.count === 0) ? (
              <p className={ps.cardHint} style={{ margin: 0 }}>
                Sin reportes en los meses recientes.
              </p>
            ) : (
              <div className={ps.list}>
                {recentMonths.map((m) => (
                  <div key={m.month} className={ps.listRow}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 12, alignItems: 'center' }}>
                      <span className={ps.rowTitle} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <IconCalendarStats size={14} aria-hidden />
                        {monthLabel(m.month)}
                      </span>
                      <span className={ps.rowMetric}>{m.count}</span>
                    </div>
                    <Bar value={m.count} max={maxMonth} color='var(--pn-ok)' />
                  </div>
                ))}
              </div>
            )}
          </PanelCard>
        </div>
      </PanelSection>
    </div>
  );
}
