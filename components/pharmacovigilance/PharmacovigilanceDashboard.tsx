'use client';

import type { ReactNode } from 'react';
import {
  IconAlertTriangle,
  IconBuilding,
  IconCalendarStats,
  IconChevronRight,
  IconCircleCheck,
  IconClipboardList,
  IconClockHour4,
  IconPill,
  IconUser,
} from '@tabler/icons-react';
import {
  KpiTile,
  PanelCard,
  PanelSection,
  StatusHero,
  ToneChip,
  panelStyles as ps,
  type StatusTone,
} from '../ui/panel/Panel';
import { CASE_STATUSES, CLASSIFICATIONS } from '../../lib/pharmacovigilance/cases';
import { OVERDUE_DAYS, type AttentionReason, type DashboardExtras } from '../../lib/pharmacovigilance/dashboard';

/**
 * Pharmacovigilance overview (redesign 2026-12-17) — Mac/iOS panel language
 * (StatusHero + KpiTile + PanelSection/PanelCard). No Chart.js: CSS bars and columns.
 */

export type PharmacovigilanceDashboardData = {
  byStatus: Record<string, number>;
  byClassification: Record<string, number>;
  byMonth: { month: string; count: number }[];
  byCompany: { company: string; count: number }[];
  reportedSerious: number;
  avgDaysToClose: number | null;
  oldestOpenDays: number;
} & Partial<DashboardExtras>;

export type PharmacovigilanceCounts = { open: number; seriousOpen: number; thisMonth: number; closed: number; total: number };

/** One color per case status (same in light and dark; status is also written as text). */
const STATUS_COLOR: Record<string, string> = {
  received: 'var(--pn-info)',
  in_review: '#32ade6',
  info_requested: 'var(--pn-warning)',
  investigating: '#af52de',
  sent_to_manufacturer: '#5856d6',
  closed_valid: 'var(--pn-ok)',
  closed_invalid: 'var(--pn-idle)',
};

const CLASS_COLOR: Record<string, string> = {
  unclassified: 'var(--pn-idle)',
  serious: 'var(--pn-critical)',
  non_serious: 'var(--pn-ok)',
};

const AGE_COLOR = ['var(--pn-ok)', 'var(--pn-info)', 'var(--pn-warning)', 'var(--pn-critical)'];

const REASON: Record<AttentionReason, { chip: string; tone: StatusTone; detail: string }> = {
  serious: { chip: 'Serio', tone: 'critical', detail: 'Posible evento serio' },
  info_requested: { chip: 'Esperando información', tone: 'warning', detail: 'Se pidió más información al reportante' },
  overdue: { chip: 'Atrasado', tone: 'warning', detail: `Más de ${OVERDUE_DAYS} días abierto` },
};

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function monthLabel(key: string, withYear = true): string {
  const [y, mo] = key.split('-');
  const name = MONTHS[Number(mo) - 1] ?? mo;
  return withYear ? `${name} ${y.slice(2)}` : name;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

const rowGrid = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 12, alignItems: 'center' } as const;
const inlineIcon = { display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 } as const;

function Bar({ value, max, color }: { value: number; max: number; color: string }) {
  const width = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <span className={ps.shareTrack} role='progressbar' aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}>
      <span className={ps.shareFill} style={{ width: `${width}%`, background: color, borderRadius: 999 }} />
    </span>
  );
}

/** Stacked share bar with its legend (parts with zero are left out of the bar). */
function ShareBar({ parts, label }: { parts: { key: string; label: string; value: number; color: string }[]; label: string }) {
  const total = parts.reduce((acc, p) => acc + p.value, 0);
  return (
    <div>
      <div className={ps.shareTrack} role='img' aria-label={`${label}: ${parts.map((p) => `${p.label} ${p.value}`).join(', ')}`} style={{ height: 10 }}>
        {total > 0 &&
          parts
            .filter((p) => p.value > 0)
            .map((p) => <span key={p.key} className={ps.shareFill} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />)}
      </div>
    </div>
  );
}

/** Monthly columns (last 12 months), current month highlighted. */
function MonthColumns({ months }: { months: { month: string; count: number }[] }) {
  const max = Math.max(1, ...months.map((m) => m.count));
  return (
    <div
      role='img'
      aria-label={`Reportes recibidos por mes: ${months.map((m) => `${monthLabel(m.month)} ${m.count}`).join(', ')}`}
      style={{ display: 'grid', gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))`, gap: 6, alignItems: 'end', height: 150, paddingTop: 8 }}
    >
      {months.map((m, i) => {
        const current = i === months.length - 1;
        const h = m.count > 0 ? Math.max(6, (m.count / max) * 100) : 2;
        return (
          <div key={m.month} title={`${monthLabel(m.month)}: ${m.count}`} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', height: '100%', minWidth: 0 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: m.count ? 'var(--pn-text)' : 'transparent', marginBottom: 4 }}>{m.count}</span>
            <span
              style={{
                width: '100%',
                maxWidth: 28,
                height: `${h}%`,
                borderRadius: 6,
                background: current ? 'var(--pn-info)' : m.count ? 'color-mix(in srgb, var(--pn-info) 45%, transparent)' : 'var(--pn-fill-strong)',
              }}
            />
            <span style={{ fontSize: 11, marginTop: 6, color: current ? 'var(--pn-text)' : 'var(--pn-muted)', fontWeight: current ? 700 : 500 }}>
              {monthLabel(m.month, false)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <div className={ps.empty}>{children}</div>;
}

export function PharmacovigilanceDashboard({
  data,
  counts,
  activeStatus,
  onSelectStatus,
  onOpenCase,
}: {
  data: PharmacovigilanceDashboardData;
  counts: PharmacovigilanceCounts;
  activeStatus: string | null;
  onSelectStatus: (key: string | null) => void;
  onOpenCase: (id: number) => void;
}) {
  const attention = data.attention ?? [];
  const attentionTotal = data.attentionTotal ?? attention.length;
  const overdueOpen = data.overdueOpen ?? 0;
  const unclassifiedOpen = data.unclassifiedOpen ?? 0;
  const infoRequested = data.byStatus.info_requested ?? 0;
  const months = data.byMonth;
  const prevMonth = months.length > 1 ? months[months.length - 2].count : 0;
  const monthDelta = counts.thisMonth - prevMonth;

  // Hero: the most urgent thing in one sentence.
  const heroTone: StatusTone = counts.seriousOpen > 0 ? 'critical' : overdueOpen > 0 || infoRequested > 0 ? 'warning' : counts.total === 0 ? 'idle' : 'ok';
  const headline =
    counts.seriousOpen > 0
      ? `${plural(counts.seriousOpen, 'caso serio abierto', 'casos serios abiertos')} con prioridad`
      : overdueOpen > 0
        ? `${plural(overdueOpen, 'caso lleva', 'casos llevan')} más de ${OVERDUE_DAYS} días abierto${overdueOpen === 1 ? '' : 's'}`
        : infoRequested > 0
          ? `${plural(infoRequested, 'caso espera', 'casos esperan')} información del reportante`
          : counts.total === 0
            ? 'Aún no hay reportes en este alcance'
            : 'Todos los casos están al día';
  const sub = [
    plural(counts.open, 'caso abierto', 'casos abiertos'),
    `${counts.thisMonth} recibido${counts.thisMonth === 1 ? '' : 's'} este mes`,
    data.avgDaysToClose != null ? `cierre promedio en ${data.avgDaysToClose} días` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const openStatuses = CASE_STATUSES.filter((s) => !s.closed);
  const closedStatuses = CASE_STATUSES.filter((s) => s.closed);
  const maxCompany = Math.max(1, ...data.byCompany.map((c) => c.count));
  const ages = data.ageBuckets ?? [];
  const maxAge = Math.max(1, ...ages.map((a) => a.count));
  const drugs = data.topDrugs ?? [];
  const maxDrug = Math.max(1, ...drugs.map((d) => d.count));
  const owners = data.byOwner ?? [];
  const maxOwner = Math.max(1, ...owners.map((o) => o.open));
  const classTotal = CLASSIFICATIONS.reduce((acc, c) => acc + (data.byClassification[c.key] ?? 0), 0);

  const statusRow = (s: (typeof CASE_STATUSES)[number]) => {
    const count = data.byStatus[s.key] ?? 0;
    const active = activeStatus === s.key;
    return (
      <button
        key={s.key}
        type='button'
        className={ps.listRowButton}
        onClick={() => onSelectStatus(active ? null : s.key)}
        aria-pressed={active}
        aria-label={`Filtrar por ${s.label}: ${count}`}
        style={{ ...rowGrid, padding: '10px 14px', background: active ? 'var(--pn-fill-strong)' : undefined }}
      >
        <span style={inlineIcon}>
          <span className={ps.swatch} style={{ background: STATUS_COLOR[s.key], borderRadius: 999 }} aria-hidden />
          <span className={ps.rowTitle} style={{ fontWeight: active ? 700 : 600 }}>
            {s.label}
          </span>
        </span>
        <span style={{ ...inlineIcon, gap: 6 }}>
          <span className={ps.rowMetric} style={{ color: count ? undefined : 'var(--pn-muted)' }}>
            {count}
          </span>
          <IconChevronRight size={14} color='var(--pn-muted)' aria-hidden />
        </span>
      </button>
    );
  };

  return (
    <div style={{ marginTop: 16 }}>
      <StatusHero tone={heroTone} kicker='Estado de farmacovigilancia' headline={headline} sub={sub} items={[]} />

      <PanelSection title='Indicadores' hint='Empresas y fechas del filtro actual'>
        <div className={ps.grid4}>
          <KpiTile
            icon={<IconClipboardList size={16} />}
            label='Casos abiertos'
            value={String(counts.open)}
            tone={counts.open > 0 ? 'info' : 'ok'}
            foot={unclassifiedOpen > 0 ? `${unclassifiedOpen} sin clasificar` : 'Todos clasificados'}
          />
          <KpiTile
            icon={<IconAlertTriangle size={16} />}
            label='Serios abiertos'
            value={String(counts.seriousOpen)}
            tone={counts.seriousOpen > 0 ? 'critical' : 'ok'}
            foot={counts.seriousOpen > 0 ? 'Atender primero' : 'Ninguno pendiente'}
          />
          <KpiTile
            icon={<IconCalendarStats size={16} />}
            label='Recibidos este mes'
            value={String(counts.thisMonth)}
            trend={months.map((m) => m.count)}
            foot={
              monthDelta === 0
                ? 'Igual que el mes anterior'
                : `${monthDelta > 0 ? '+' : ''}${monthDelta} frente al mes anterior`
            }
          />
          <KpiTile
            icon={<IconClockHour4 size={16} />}
            label='Tiempo de cierre'
            value={data.avgDaysToClose != null ? String(data.avgDaysToClose) : '—'}
            unit={data.avgDaysToClose != null ? 'días' : undefined}
            tone={data.oldestOpenDays > 30 ? 'warning' : undefined}
            foot={`Abierto más antiguo: ${plural(data.oldestOpenDays, 'día', 'días')}`}
          />
        </div>
      </PanelSection>

      <PanelSection title='Seguimiento' hint='Toque un caso para abrirlo o un estado para filtrar la lista'>
        <div className={ps.grid2}>
          <PanelCard
            title='Requieren atención'
            description={
              attentionTotal > attention.length
                ? `Se muestran ${attention.length} de ${attentionTotal}: serios primero, luego los que esperan información y los atrasados.`
                : 'Serios primero, luego los que esperan información y los atrasados.'
            }
          >
            {attention.length === 0 ? (
              <Empty>
                <IconCircleCheck size={22} color='var(--pn-ok)' style={{ display: 'block', margin: '0 auto 6px' }} aria-hidden />
                Nada pendiente: no hay casos serios, atrasados ni esperando información.
              </Empty>
            ) : (
              <div className={ps.list}>
                {attention.map((a) => {
                  const reason = REASON[a.reason];
                  return (
                    <button
                      key={a.id}
                      type='button'
                      className={ps.listRowButton}
                      onClick={() => onOpenCase(a.id)}
                      aria-label={`Abrir el caso ${a.consecutive || a.id}`}
                      style={{ ...rowGrid, padding: '12px 14px' }}
                    >
                      <span style={{ minWidth: 0 }}>
                        <span className={ps.rowTitle} style={{ display: 'block' }}>
                          {a.consecutive || `#${a.id}`} · {a.drug || 'Sin medicamento'}
                        </span>
                        <span className={ps.rowSub} style={{ display: 'block' }}>
                          {a.company} · {plural(a.daysOpen, 'día', 'días')} · {reason.detail}
                        </span>
                      </span>
                      <ToneChip tone={reason.tone} label={reason.chip} />
                    </button>
                  );
                })}
              </div>
            )}
          </PanelCard>

          <PanelCard
            title='Flujo del caso'
            description={activeStatus ? 'Filtro de estado activo en la lista.' : 'Dónde está cada caso dentro del proceso.'}
            actions={
              activeStatus ? (
                <button type='button' className={ps.linkButton} style={{ border: 0, padding: 0, width: 'auto' }} onClick={() => onSelectStatus(null)}>
                  Quitar filtro
                </button>
              ) : undefined
            }
          >
            <ShareBar
              label='Casos abiertos por estado'
              parts={openStatuses.map((s) => ({ key: s.key, label: s.label, value: data.byStatus[s.key] ?? 0, color: STATUS_COLOR[s.key] }))}
            />
            <div className={ps.list} style={{ marginTop: 12 }}>
              {openStatuses.map(statusRow)}
            </div>
            <div className={ps.list} style={{ marginTop: 10 }}>
              {closedStatuses.map(statusRow)}
            </div>
          </PanelCard>
        </div>
      </PanelSection>

      <PanelSection title='Análisis' hint='Tendencia, antigüedad, clasificación y carga'>
        <div className={ps.grid2}>
          <PanelCard title='Recibidos por mes' description='Últimos 12 meses; el mes actual resaltado.'>
            {months.every((m) => m.count === 0) ? <Empty>{'Sin reportes en los últimos 12 meses.'}</Empty> : <MonthColumns months={months} />}
          </PanelCard>

          <PanelCard title='Antigüedad de los abiertos' description={`Más de ${OVERDUE_DAYS} días se considera atrasado.`}>
            {counts.open === 0 ? (
              <Empty>No hay casos abiertos.</Empty>
            ) : (
              <div className={ps.list}>
                {ages.map((a, i) => (
                  <div key={a.key} className={ps.listRow}>
                    <div style={rowGrid}>
                      <span className={ps.rowTitle}>{a.label}</span>
                      <span className={ps.rowMetric}>{a.count}</span>
                    </div>
                    <Bar value={a.count} max={maxAge} color={AGE_COLOR[i] ?? 'var(--pn-idle)'} />
                  </div>
                ))}
              </div>
            )}
          </PanelCard>

          <PanelCard
            title='Clasificación'
            description={`El reportante marcó serio en ${plural(data.reportedSerious, 'reporte', 'reportes')}. La clasificación final la hace Farmacovigilancia.`}
          >
            <ShareBar
              label='Clasificación de los casos'
              parts={CLASSIFICATIONS.map((c) => ({ key: c.key, label: c.label, value: data.byClassification[c.key] ?? 0, color: CLASS_COLOR[c.key] }))}
            />
            <div className={ps.list} style={{ marginTop: 12 }}>
              {CLASSIFICATIONS.map((c) => {
                const count = data.byClassification[c.key] ?? 0;
                const pct = classTotal ? Math.round((count / classTotal) * 100) : 0;
                return (
                  <div key={c.key} className={ps.listRow} style={rowGrid}>
                    <span style={inlineIcon}>
                      <span className={ps.swatch} style={{ background: CLASS_COLOR[c.key], borderRadius: 999 }} aria-hidden />
                      <span className={ps.rowTitle}>{c.label}</span>
                    </span>
                    <span className={ps.rowMetric}>
                      {count} <span className={ps.rowMetricSub}>· {pct}%</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </PanelCard>

          <PanelCard title='Por empresa' description='Reportes en el alcance actual.'>
            {data.byCompany.length === 0 ? (
              <Empty>Sin reportes.</Empty>
            ) : (
              <div className={ps.list}>
                {data.byCompany.map((c) => (
                  <div key={c.company} className={ps.listRow}>
                    <div style={rowGrid}>
                      <span className={ps.rowTitle} style={inlineIcon}>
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

          <PanelCard title='Medicamentos más reportados' description='Los 5 con más reportes en el alcance actual.'>
            {drugs.length === 0 ? (
              <Empty>Los reportes no traen medicamento.</Empty>
            ) : (
              <div className={ps.list}>
                {drugs.map((d) => (
                  <div key={d.drug} className={ps.listRow}>
                    <div style={rowGrid}>
                      <span className={ps.rowTitle} style={inlineIcon} title={d.drug}>
                        <IconPill size={14} stroke={2} aria-hidden />
                        {d.drug}
                      </span>
                      <span className={ps.rowMetric}>{d.count}</span>
                    </div>
                    <Bar value={d.count} max={maxDrug} color='#af52de' />
                  </div>
                ))}
              </div>
            )}
          </PanelCard>

          <PanelCard title='Carga por responsable' description={`Casos abiertos de cada responsable y cuántos pasan de ${OVERDUE_DAYS} días.`}>
            {owners.length === 0 ? (
              <Empty>No hay casos abiertos.</Empty>
            ) : (
              <div className={ps.list}>
                {owners.map((o) => (
                  <div key={o.owner} className={ps.listRow}>
                    <div style={rowGrid}>
                      <span className={ps.rowTitle} style={inlineIcon} title={o.owner}>
                        <IconUser size={14} stroke={2} aria-hidden />
                        {o.owner}
                      </span>
                      <span style={{ ...inlineIcon, gap: 8 }}>
                        {o.overdue > 0 ? <ToneChip tone='warning' label={`${o.overdue} atrasado${o.overdue === 1 ? '' : 's'}`} /> : null}
                        <span className={ps.rowMetric}>{o.open}</span>
                      </span>
                    </div>
                    <Bar value={o.open} max={maxOwner} color='var(--pn-info)' />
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
