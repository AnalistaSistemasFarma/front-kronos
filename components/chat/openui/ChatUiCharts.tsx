'use client';

import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Box, Group, Text, Tooltip } from '@mantine/core';
import type { ChartData, ChartOptions, ScriptableContext, TooltipItem } from 'chart.js';
import { ChartBox } from '../../charts/ChartBox';
import { useDashboardChartPalette } from '../../dashboard/useDashboardChartPalette';
import type { ChartFormat, ChatUiNode } from '../../../lib/chat/openui/parse';
import { formatChartValue, formatPercent, rightAxisFormat } from '../../../lib/chat/openui/format';

/**
 * OpenUI Chart renderer (all chart kinds) and the StatCard sparkline.
 *
 * Chart.js (already used by the dashboards through ChartBox) draws bar, barH,
 * stacked, stackedH, line, area, pie, donut and combo. Funnel, gauge and heatmap are
 * plain HTML/SVG: Chart.js has no native kind for them and no plugin is added.
 * Colors come from the dashboard palette (light/dark); motion is turned off
 * with prefers-reduced-motion.
 */

export type ChartNode = Extract<ChatUiNode, { kind: 'chart' }>;

/**
 * Optional click support (used by "Mis tableros" for cross-filter and drill-down):
 * `onSelect(index)` receives the index of the clicked label; `selected` dims the others.
 */
export interface ChartSelection {
  onSelect?: (index: number) => void;
  selected?: number | null;
  /** Heatmap: click on a cell (row = series index, column = label index). */
  onSelectCell?: (row: number, column: number) => void;
  /** Heatmap: selected column (label index); `selected` is the selected row. */
  selectedColumn?: number | null;
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(REDUCED_MOTION_QUERY);
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);
  return reduced;
}

/** #rrggbb + alpha (0-1) -> rgba(). */
function alpha(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function ariaLabel(node: ChartNode): string {
  const kind: Record<ChartNode['chartType'], string> = {
    bar: 'Gráfico de barras',
    barH: 'Gráfico de barras horizontales',
    stacked: 'Gráfico de barras apiladas',
    stackedH: 'Gráfico de barras horizontales apiladas',
    line: 'Gráfico de líneas',
    area: 'Gráfico de área',
    pie: 'Gráfico circular',
    donut: 'Gráfico de dona',
    combo: 'Gráfico combinado de barras y línea',
    funnel: 'Embudo',
    gauge: 'Indicador de cumplimiento',
    heatmap: 'Mapa de calor',
  };
  return node.title ? `${kind[node.chartType]}: ${node.title}` : kind[node.chartType];
}

// ---------------------------------------------------------------------------
// Chart.js kinds
// ---------------------------------------------------------------------------

type CartesianKind = 'bar' | 'barH' | 'stacked' | 'stackedH' | 'line' | 'area' | 'combo';

function CartesianChart({ node, kind, reduced, onSelect, selected }: { node: ChartNode; kind: CartesianKind; reduced: boolean } & ChartSelection) {
  const { categoricalPalette, labelColor } = useDashboardChartPalette();
  const format = node.format;
  const horizontal = kind === 'barH' || kind === 'stackedH';
  const lineLike = kind === 'line' || kind === 'area';
  const lastIndex = node.series.length - 1;

  const data = useMemo(() => {
    return {
      labels: node.labels,
      datasets: node.series.map((s, i) => {
        const color = categoricalPalette[i % categoricalPalette.length];
        const isComboLine = kind === 'combo' && i === lastIndex;
        if (lineLike || isComboLine) {
          return {
            type: 'line' as const,
            label: s.name,
            data: s.values,
            borderColor: color,
            pointBackgroundColor: color,
            pointRadius: node.labels.length > 24 ? 0 : 3,
            pointHoverRadius: 5,
            borderWidth: 2,
            tension: 0.3,
            fill: kind === 'area' ? 'origin' : false,
            backgroundColor:
              kind === 'area'
                ? (ctx: ScriptableContext<'line'>) => {
                    const area = ctx.chart.chartArea;
                    if (!area) return alpha(color, 0.25);
                    const gradient = ctx.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
                    gradient.addColorStop(0, alpha(color, 0.45));
                    gradient.addColorStop(1, alpha(color, 0.02));
                    return gradient;
                  }
                : color,
            yAxisID: isComboLine ? 'y1' : 'y',
            order: 0,
          };
        }
        const dimmed = selected !== null && selected !== undefined;
        return {
          type: 'bar' as const,
          label: s.name,
          data: s.values,
          backgroundColor: dimmed ? node.labels.map((_, j) => (j === selected ? color : alpha(color, 0.3))) : color,
          borderColor: color,
          borderWidth: 0,
          borderRadius: 4,
          maxBarThickness: 48,
          yAxisID: horizontal ? undefined : 'y',
          order: 1,
        };
      }),
    };
  }, [node, categoricalPalette, kind, lineLike, horizontal, lastIndex, selected]);

  const options = useMemo(() => {
    const valueTicks = { color: labelColor, callback: (v: string | number) => formatChartValue(Number(v), format, { compact: true }) };
    const categoryTicks = { color: labelColor, autoSkip: true, maxRotation: 30 };
    const stacked = kind === 'stacked' || kind === 'stackedH';
    const scales: Record<string, unknown> = horizontal
      ? { x: { stacked, beginAtZero: true, ticks: valueTicks }, y: { stacked, ticks: { ...categoryTicks, maxRotation: 0 } } }
      : {
          x: { stacked, ticks: categoryTicks },
          y: { stacked, beginAtZero: true, ticks: valueTicks },
        };
    if (kind === 'combo') {
      const right = rightAxisFormat(format);
      scales.y1 = {
        position: 'right',
        beginAtZero: true,
        grid: { drawOnChartArea: false },
        ticks: { color: labelColor, callback: (v: string | number) => formatChartValue(Number(v), right, { compact: true }) },
      };
    }
    return {
      responsive: true,
      maintainAspectRatio: false,
      indexAxis: horizontal ? 'y' : 'x',
      interaction: { mode: 'index', intersect: false },
      animation: reduced ? false : { duration: 700 },
      plugins: {
        legend: { display: node.series.length > 1, position: 'bottom', labels: { color: labelColor, boxWidth: 12, usePointStyle: true } },
        title: { display: false },
        tooltip: {
          callbacks: {
            label: (item: TooltipItem<'bar'>) => {
              const fmt = kind === 'combo' && item.datasetIndex === lastIndex ? rightAxisFormat(format) : format;
              return `${item.dataset.label ?? ''}: ${formatChartValue(Number(item.raw), fmt)}`;
            },
          },
        },
      },
      scales,
    };
  }, [kind, horizontal, labelColor, format, node.series.length, reduced, lastIndex]);

  const height = horizontal ? Math.min(560, Math.max(200, node.labels.length * 30 * Math.max(1, node.series.length * 0.6) + 50)) : 240;
  const boxType = lineLike ? 'line' : 'bar';
  return (
    <div role='img' aria-label={ariaLabel(node)}>
      <ChartBox
        type={boxType}
        data={data as unknown as ChartData<typeof boxType>}
        options={options as unknown as ChartOptions<typeof boxType>}
        height={height}
        // Same key across data changes: Chart.js updates the same instance and animates the values.
        entranceKey={reduced ? 'static' : kind}
        onChartClick={onSelect ? (index) => index !== null && onSelect(index) : undefined}
      />
    </div>
  );
}

/** Legend below a pie/donut: swatch, label, value and share. */
function SliceLegend({ node, colors, total, onSelect, selected }: { node: ChartNode; colors: readonly string[]; total: number } & ChartSelection) {
  const values = node.series[0].values;
  return (
    <Box component='ul' className='chat-ui__legend' style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexWrap: 'wrap', gap: '4px 14px' }}>
      {node.labels.map((label, i) => (
        <Box
          component='li'
          key={i}
          onClick={onSelect ? () => onSelect(i) : undefined}
          style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, cursor: onSelect ? 'pointer' : undefined, opacity: selected !== null && selected !== undefined && selected !== i ? 0.5 : 1 }}
        >
          <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: colors[i % colors.length], flex: '0 0 auto' }} />
          <Text size='xs' style={{ overflowWrap: 'anywhere' }}>
            {label}: <b>{formatChartValue(values[i] ?? 0, node.format)}</b>{' '}
            <Text span size='xs' c='dimmed'>
              ({formatPercent(total > 0 ? ((values[i] ?? 0) / total) * 100 : 0)})
            </Text>
          </Text>
        </Box>
      ))}
    </Box>
  );
}

function PieChart({ node, reduced, onSelect, selected }: { node: ChartNode; reduced: boolean } & ChartSelection) {
  const { categoricalPalette, isDark } = useDashboardChartPalette();
  const donut = node.chartType === 'donut';
  const values = node.series[0].values;
  const total = values.reduce((a, b) => a + b, 0);
  const data = useMemo(
    () => ({
      labels: node.labels,
      datasets: [
        {
          label: node.series[0].name,
          data: node.labels.map((_, i) => values[i] ?? 0),
          backgroundColor: node.labels.map((_, i) => {
            const c = categoricalPalette[i % categoricalPalette.length];
            return selected !== null && selected !== undefined && selected !== i ? alpha(c, 0.3) : c;
          }),
          borderColor: isDark ? '#1f2840' : '#ffffff',
          borderWidth: 2,
          hoverOffset: 6,
        },
      ],
    }),
    [node, values, categoricalPalette, isDark, selected]
  );
  const options = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      cutout: donut ? '62%' : 0,
      animation: reduced ? false : { duration: 700, animateRotate: true },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (item: TooltipItem<'doughnut'>) => {
              const v = Number(item.raw);
              return `${item.label}: ${formatChartValue(v, node.format)} (${formatPercent(total > 0 ? (v / total) * 100 : 0)})`;
            },
          },
        },
      },
    }),
    [donut, reduced, node.format, total]
  );
  return (
    <div role='img' aria-label={ariaLabel(node)}>
      <Box style={{ position: 'relative' }}>
        <ChartBox
          type='doughnut'
          data={data as ChartData<'doughnut'>}
          options={options as ChartOptions<'doughnut'>}
          height={220}
          entranceKey={reduced ? 'static' : 'pie'}
          onChartClick={onSelect ? (index) => index !== null && onSelect(index) : undefined}
        />
        {donut && (
          <Box
            aria-hidden
            style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}
          >
            <Text size='xs' c='dimmed'>
              Total
            </Text>
            <Text fw={700} size='lg'>
              {formatChartValue(total, node.format, { compact: total >= 1_000_000 })}
            </Text>
          </Box>
        )}
      </Box>
      <SliceLegend node={node} colors={categoricalPalette} total={total} onSelect={onSelect} selected={selected} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// HTML/SVG kinds
// ---------------------------------------------------------------------------

/** Grows from 0 on mount unless the person prefers reduced motion. */
function useEntrance(reduced: boolean): boolean {
  const [shown, setShown] = useState(reduced);
  useEffect(() => {
    if (reduced) {
      setShown(true);
      return;
    }
    const id = window.setTimeout(() => setShown(true), 40);
    return () => window.clearTimeout(id);
  }, [reduced]);
  return shown;
}

function FunnelChart({ node, reduced, onSelect, selected }: { node: ChartNode; reduced: boolean } & ChartSelection) {
  const { categoricalPalette } = useDashboardChartPalette();
  const shown = useEntrance(reduced);
  const values = node.labels.map((_, i) => node.series[0].values[i] ?? 0);
  const top = Math.max(...values, 0);
  const first = values[0] ?? 0;
  const transition = reduced ? undefined : 'width 700ms cubic-bezier(0.22, 1, 0.36, 1)';
  return (
    <Box role='img' aria-label={ariaLabel(node)} className='chat-ui__funnel'>
      {node.labels.map((label, i) => {
        const v = values[i];
        const width = top > 0 ? Math.max(6, (v / top) * 100) : 6;
        const fromStart = i > 0 && first > 0 ? formatPercent((v / first) * 100) : null;
        const fromPrev = i > 0 && values[i - 1] > 0 ? formatPercent((v / values[i - 1]) * 100) : null;
        const color = categoricalPalette[i % categoricalPalette.length];
        return (
          <Tooltip key={i} label={fromPrev ? `${fromPrev} de la etapa anterior` : node.series[0].name} withArrow>
            <Box
              style={{ marginBottom: 6, cursor: onSelect ? 'pointer' : undefined, opacity: selected !== null && selected !== undefined && selected !== i ? 0.5 : 1 }}
              onClick={onSelect ? () => onSelect(i) : undefined}
            >
              <Group justify='space-between' gap={6} wrap='nowrap'>
                <Text size='xs' fw={600} style={{ overflowWrap: 'anywhere' }}>
                  {label}
                </Text>
                <Text size='xs' style={{ whiteSpace: 'nowrap' }}>
                  <b>{formatChartValue(v, node.format)}</b>
                  {fromStart && (
                    <Text span size='xs' c='dimmed'>
                      {' '}
                      · {fromStart}
                    </Text>
                  )}
                </Text>
              </Group>
              <Box style={{ display: 'flex', justifyContent: 'center' }}>
                <Box
                  style={{
                    height: 22,
                    width: shown ? `${width}%` : '0%',
                    background: color,
                    borderRadius: 4,
                    transition,
                  }}
                />
              </Box>
            </Box>
          </Tooltip>
        );
      })}
    </Box>
  );
}

function GaugeChart({ node, reduced }: { node: ChartNode; reduced: boolean }) {
  const { categoricalPalette, isDark } = useDashboardChartPalette();
  const shown = useEntrance(reduced);
  const value = node.series[0].values[0] ?? 0;
  const goal = node.target ?? node.max ?? 0;
  const end = node.max ?? Math.max(node.target ?? 0, value);
  const ratio = end > 0 ? Math.min(1, Math.max(0, value / end)) : 0;
  const pct = goal > 0 ? (value / goal) * 100 : 0;
  const color = pct >= 100 ? '#16a34a' : pct >= 70 ? categoricalPalette[0] : '#d97706';
  // Semicircle of radius 80 centered at (100, 100); its length is PI * 80.
  const length = Math.PI * 80;
  const targetAngle = node.target !== undefined && end > 0 ? Math.PI * (1 - Math.min(1, node.target / end)) : null;
  const track = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.08)';
  const label = node.labels[0] ?? node.series[0].name;
  return (
    <Box role='img' aria-label={`${ariaLabel(node)}. ${label}: ${formatChartValue(value, node.format)} de ${formatChartValue(goal, node.format)} (${formatPercent(pct)})`} style={{ maxWidth: 280, margin: '0 auto' }}>
      <svg viewBox='0 0 200 118' width='100%' aria-hidden focusable='false'>
        <path d='M 20 100 A 80 80 0 0 1 180 100' fill='none' stroke={track} strokeWidth={16} strokeLinecap='round' />
        <path
          d='M 20 100 A 80 80 0 0 1 180 100'
          fill='none'
          stroke={color}
          strokeWidth={16}
          strokeLinecap='round'
          strokeDasharray={length}
          strokeDashoffset={shown ? length * (1 - ratio) : length}
          style={{ transition: reduced ? undefined : 'stroke-dashoffset 900ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        />
        {targetAngle !== null && (
          <line
            x1={100 + 66 * Math.cos(targetAngle)}
            y1={100 - 66 * Math.sin(targetAngle)}
            x2={100 + 94 * Math.cos(targetAngle)}
            y2={100 - 94 * Math.sin(targetAngle)}
            stroke='currentColor'
            strokeWidth={2}
            opacity={0.6}
          />
        )}
        <text x='100' y='86' textAnchor='middle' fontSize='26' fontWeight='700' fill='currentColor'>
          {formatPercent(pct)}
        </text>
        <text x='100' y='108' textAnchor='middle' fontSize='11' fill='currentColor' opacity={0.7}>
          {label}
        </text>
      </svg>
      <Text size='xs' ta='center' c='dimmed'>
        {formatChartValue(value, node.format)} de {formatChartValue(goal, node.format)}
      </Text>
    </Box>
  );
}

function HeatmapChart({ node, reduced, onSelect, selected, onSelectCell, selectedColumn }: { node: ChartNode; reduced: boolean } & ChartSelection) {
  const { categoricalPalette, isDark } = useDashboardChartPalette();
  const shown = useEntrance(reduced);
  const base = categoricalPalette[0];
  // A cell without a value (null after the JSON trip) stays empty and does not move the color scale.
  const all = node.series.flatMap((s) => s.values).filter((v) => Number.isFinite(v));
  const min = all.length ? Math.min(...all) : 0;
  const max = all.length ? Math.max(...all) : 0;
  const span = max - min || 1;
  const hasRow = selected !== null && selected !== undefined;
  const hasColumn = selectedColumn !== null && selectedColumn !== undefined;
  const cellStyle: CSSProperties = { padding: '4px 2px', textAlign: 'center', fontSize: 11, minWidth: 30, borderRadius: 4 };
  return (
    <Box>
      <div className='chat-md__table-wrap'>
        <table role='table' aria-label={ariaLabel(node)} style={{ borderCollapse: 'separate', borderSpacing: 2, width: '100%' }}>
          <thead>
            <tr>
              <th scope='col' />
              {node.labels.map((l, i) => (
                <th key={i} scope='col' style={{ fontSize: 11, fontWeight: 600, padding: '0 2px', whiteSpace: 'nowrap' }}>
                  {l}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {node.series.map((s, r) => (
              <tr key={r}>
                <th
                  scope='row'
                  onClick={onSelect ? () => onSelect(r) : undefined}
                  style={{ fontSize: 11, fontWeight: 600, textAlign: 'left', paddingRight: 6, whiteSpace: 'nowrap', cursor: onSelect ? 'pointer' : undefined }}
                >
                  {s.name}
                </th>
                {node.labels.map((l, c) => {
                  const v = Number.isFinite(s.values[c]) ? s.values[c] : undefined;
                  const t = v === undefined ? 0 : (v - min) / span;
                  const strong = t > 0.55;
                  const dimmed = (hasRow && selected !== r) || (hasColumn && selectedColumn !== c);
                  const click = onSelectCell ? () => onSelectCell(r, c) : onSelect ? () => onSelect(r) : undefined;
                  return (
                    <td
                      key={c}
                      title={`${s.name} · ${l}: ${v === undefined ? '-' : formatChartValue(v, node.format)}`}
                      onClick={click}
                      style={{
                        ...cellStyle,
                        cursor: click ? 'pointer' : undefined,
                        background: v === undefined ? 'transparent' : alpha(base, 0.08 + t * 0.87),
                        color: strong ? '#ffffff' : undefined,
                        opacity: shown ? (dimmed ? 0.35 : 1) : 0,
                        transition: reduced ? undefined : `opacity 500ms ease ${Math.min(400, (r + c) * 15)}ms, background-color 600ms ease`,
                      }}
                    >
                      {v === undefined ? '' : formatChartValue(v, node.format, { compact: Math.abs(v) >= 10_000 })}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Group gap={6} mt={4} wrap='nowrap' aria-hidden>
        <Text size='xs' c='dimmed'>
          {formatChartValue(min, node.format, { compact: Math.abs(min) >= 10_000 })}
        </Text>
        <Box style={{ flex: '0 1 140px', height: 8, borderRadius: 4, background: `linear-gradient(90deg, ${alpha(base, 0.08)}, ${alpha(base, 0.95)})`, border: isDark ? '1px solid rgba(255,255,255,0.1)' : undefined }} />
        <Text size='xs' c='dimmed'>
          {formatChartValue(max, node.format, { compact: Math.abs(max) >= 10_000 })}
        </Text>
      </Group>
    </Box>
  );
}

export function ChartView({ node, onSelect, selected, onSelectCell, selectedColumn }: { node: ChartNode } & ChartSelection) {
  const reduced = usePrefersReducedMotion();
  let body: ReactNode;
  switch (node.chartType) {
    case 'pie':
    case 'donut':
      body = <PieChart node={node} reduced={reduced} onSelect={onSelect} selected={selected} />;
      break;
    case 'funnel':
      body = <FunnelChart node={node} reduced={reduced} onSelect={onSelect} selected={selected} />;
      break;
    case 'gauge':
      body = <GaugeChart node={node} reduced={reduced} />;
      break;
    case 'heatmap':
      body = <HeatmapChart node={node} reduced={reduced} onSelect={onSelect} selected={selected} onSelectCell={onSelectCell} selectedColumn={selectedColumn} />;
      break;
    default:
      body = <CartesianChart node={node} kind={node.chartType} reduced={reduced} onSelect={onSelect} selected={selected} />;
  }
  return (
    <Box className='chat-ui__chart' style={{ minWidth: 0, maxWidth: '100%' }}>
      {node.title && (
        <Text size='sm' fw={600} mb={4}>
          {node.title}
        </Text>
      )}
      {body}
    </Box>
  );
}

/** Mini line of a StatCard; the color follows the trend. */
export function Sparkline({ points, color, label }: { points: number[]; color: string; label: string }) {
  const reduced = usePrefersReducedMotion();
  const shown = useEntrance(reduced);
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const w = 100;
  const h = 28;
  const coords = points.map((v, i) => [(i / (points.length - 1)) * w, h - 2 - ((v - min) / span) * (h - 4)] as const);
  const d = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const area = `${d} L ${w} ${h} L 0 ${h} Z`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width='100%' height={h} preserveAspectRatio='none' role='img' aria-label={label} style={{ display: 'block', marginTop: 4 }}>
      <path d={area} fill={color} opacity={0.12} />
      <path
        d={d}
        fill='none'
        stroke={color}
        strokeWidth={2}
        vectorEffect='non-scaling-stroke'
        pathLength={1}
        strokeDasharray={1}
        strokeDashoffset={shown ? 0 : 1}
        style={{ transition: reduced ? undefined : 'stroke-dashoffset 900ms ease-out' }}
      />
    </svg>
  );
}
