'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActionIcon, Alert, Code, Drawer, Group, Loader, SegmentedControl, Select, TextInput, Tooltip } from '@mantine/core';
import { IconAlertTriangle, IconBrain, IconCpu, IconInfoCircle, IconMessages, IconRefresh, IconSearch, IconUsersGroup } from '@tabler/icons-react';
import type { AccountUsage, AgentUsage, AgentUsageReport, RangeKey } from '../../lib/agent-usage/report';
import { AGENT_ALERT_THRESHOLDS } from '../../lib/agent-usage/report';
import { POINT_USD, PRICE_SOURCE } from '../../lib/agent-usage/prices';
import type { Platform, UsageMode } from '../../lib/agent-usage/ingest';
import { useTheme } from '../providers';
import { seriesColor, type StatusTone } from './colors';
import { formatAgo, formatDateTime, formatInt, formatMs, formatValue, percentChange } from './format';
import { MetricLineChart } from './MetricLineChart';
import { SignalTile } from './SignalTile';
import { ToneChip } from './StatusHero';
import styles from './monitor.module.css';
import own from './agents.module.css';

/** Tab «Agentes» of the Monitor del sistema: what each AI agent consumes and how much it is used. */

type Response = AgentUsageReport & { range: RangeKey; generatedAt: string; tablesMissing?: boolean };
type SortKey = 'points' | 'memory' | 'cpu' | 'processes' | 'conversations' | 'people' | 'perConversation';

const RANGES: Array<{ value: RangeKey; label: string }> = [
  { value: '24h', label: '24 h' },
  { value: '7d', label: '7 días' },
  { value: '30d', label: '30 días' },
  { value: '90d', label: '90 días' },
];
const PLATFORM_LABEL: Record<Platform, string> = { 'claude-code': 'Claude Code', openclaw: 'openclaw', strands: 'Strands', other: 'Otros' };
const MODES: Array<{ key: UsageMode; label: string }> = [
  { key: 'interactive', label: 'Conversaciones' },
  { key: 'subagent', label: 'Subagentes' },
  { key: 'bridge', label: 'Proyectos' },
  { key: 'background', label: 'Tareas automáticas' },
];
const COLUMNS: Array<{ key: SortKey; label: string; hint: string; wide?: boolean }> = [
  { key: 'points', label: 'Consumo', hint: 'Puntos de consumo equivalente en el periodo' },
  { key: 'memory', label: 'Memoria', hint: 'Memoria actual: la propia más su parte de los procesos compartidos' },
  { key: 'cpu', label: 'CPU', hint: 'Promedio de los últimos 5 minutos. 100 % = un núcleo completo', wide: true },
  { key: 'processes', label: 'Procesos', hint: 'Procesos propios abiertos ahora', wide: true },
  { key: 'conversations', label: 'Conversaciones', hint: 'Conversaciones por día en las que el agente respondió a una persona', wide: true },
  { key: 'people', label: 'Personas', hint: 'Personas distintas a las que respondió', wide: true },
  { key: 'perConversation', label: 'Por conversación', hint: 'Puntos de consumo por cada conversación útil', wide: true },
];

const gb = (bytes: number) => (bytes >= 1024 ** 3 ? `${formatValue(bytes / 1024 ** 3, 1)} GB` : `${formatInt(bytes / 1024 ** 2)} MB`);
const points = (n: number) => formatValue(n, n >= 100 ? 0 : 1);
const memoryOf = (a: AgentUsage) => a.memBytes + a.sharedMemBytes;

function sortValue(a: AgentUsage, key: SortKey): number {
  switch (key) {
    case 'points': return a.points;
    case 'memory': return memoryOf(a);
    case 'cpu': return a.cpuPct ?? -1;
    case 'processes': return a.processes;
    case 'conversations': return a.conversations;
    case 'people': return a.people;
    case 'perConversation': return a.pointsPerConversation ?? -1;
  }
}

function quotaTone(pct: number | null): StatusTone {
  if (pct == null) return 'idle';
  if (pct >= AGENT_ALERT_THRESHOLDS.account.critical) return 'critical';
  return pct >= AGENT_ALERT_THRESHOLDS.account.warning ? 'warning' : 'ok';
}

function bucketLabel(bucket: string): string {
  if (bucket.includes('T')) return new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota' }).format(new Date(bucket));
  return new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(bucket));
}

function AccountCard({ account }: { account: AccountUsage }) {
  const tone = quotaTone(account.weekPct);
  const width = Math.min(100, account.weekPct ?? 0);
  return (
    <div className={styles.listRow}>
      <Group justify="space-between" wrap="nowrap" gap="sm">
        <span className={styles.rowTitle}>{account.label}</span>
        <ToneChip tone={tone} label={account.weekPct == null ? 'Sin medición' : `${formatInt(account.weekPct)} % de la semana`} />
      </Group>
      <div className={styles.shareTrack} style={{ margin: '8px 0' }}>
        <div className={styles.shareFill} style={{ width: `${width}%`, background: `var(--sm-${tone})` }} />
      </div>
      <div className={styles.rowSub}>
        {account.weekResetAt && `Renovación: ${formatDateTime(account.weekResetAt).replace(/\.$/, '')}. `}
        {account.projectedPct != null && `Si sigue a este ritmo, cierra la semana en ${formatInt(account.projectedPct)} %. `}
        {account.fiveHourPct != null && `Ventana de 5 horas: ${formatInt(account.fiveHourPct)} %. `}
        {account.points > 0 && `Consumo medido: ${points(account.points)} puntos.`}
      </div>
      <div className={styles.rowSub}>
        {account.agents.length === 1 ? 'La usa: ' : `La comparten ${account.agents.length}: `}
        {account.agents.join(', ')}
      </div>
    </div>
  );
}

function AgentDetail({ agent, report }: { agent: AgentUsage; report: AgentUsageReport }) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const labels = report.buckets.map(bucketLabel);
  const account = report.accounts.find((a) => a.alias === agent.account);
  const total = MODES.reduce((s, m) => s + agent.modes[m.key], 0);
  const reads = agent.tokens.cacheRead + agent.tokens.input + agent.tokens.cacheWrite5m + agent.tokens.cacheWrite1h;
  const stats: Array<[string, string]> = [
    ['Consumo', `${points(agent.points)} puntos`],
    ['Referencia API (estimado)', `US$ ${formatValue(agent.usd, agent.usd >= 100 ? 0 : 2)}`],
    ['Memoria propia', gb(agent.memBytes)],
    ['Parte de lo compartido', agent.sharedMemBytes ? gb(agent.sharedMemBytes) : 'No aplica'],
    ['Llamadas al modelo', formatInt(agent.requests)],
    ['Turnos', formatInt(agent.turns)],
    ['Personas', formatInt(agent.people)],
    ['Conversaciones útiles', formatInt(agent.conversations)],
  ];
  return (
    <>
      <p className={styles.cardHint}>
        {PLATFORM_LABEL[agent.platform]} · Mac {agent.machine} · {agent.isOnline ? 'encendido' : 'apagado'}
        {account ? ` · ${account.label}` : ''}
      </p>
      <div className={own.stats}>
        {stats.map(([label, value]) => (
          <div key={label}>
            <span className={own.sub}>{label}</span>
            <b>{value}</b>
          </div>
        ))}
      </div>
      <h3 className={styles.cardTitle}>Consumo en el tiempo</h3>
      <MetricLineChart labels={labels} series={[{ label: 'Puntos', colorIndex: 0, values: agent.series.map((v) => Math.round(v * 100) / 100) }]} unit="puntos" height={180} />
      <h3 className={styles.cardTitle} style={{ marginTop: 20 }}>Memoria en el tiempo</h3>
      {agent.memorySeries.filter((v) => v != null).length < 2 ? (
        <div className={styles.empty}>Aún no hay suficientes mediciones en este periodo.</div>
      ) : (
        <MetricLineChart labels={labels} series={[{ label: 'Memoria', colorIndex: 1, values: agent.memorySeries.map((v) => (v == null ? null : Math.round((v / 1024 ** 3) * 100) / 100)) }]} unit="GB" height={180} />
      )}
      {total > 0 && (
        <>
          <h3 className={styles.cardTitle} style={{ marginTop: 20 }}>En qué se fue el consumo</h3>
          <div className={own.bar}>
            {MODES.map((m, i) => (
              <div key={m.key} style={{ width: `${(100 * agent.modes[m.key]) / total}%`, background: seriesColor(i, isDark) }} />
            ))}
          </div>
          <div className={own.legend}>
            {MODES.filter((m) => agent.modes[m.key] > 0).map((m) => (
              <span key={m.key}>
                <i style={{ background: seriesColor(MODES.indexOf(m), isDark) }} />
                {m.label}: {formatValue((100 * agent.modes[m.key]) / total, 0)} %
              </span>
            ))}
          </div>
        </>
      )}
      {reads > 0 && (
        <p className={styles.cardHint} style={{ marginTop: 16 }}>
          Tokens: {formatInt(agent.tokens.input)} nuevos, {formatInt(agent.tokens.cacheWrite5m + agent.tokens.cacheWrite1h)} guardados en caché,{' '}
          {formatInt(agent.tokens.cacheRead)} leídos de caché ({formatValue((100 * agent.tokens.cacheRead) / reads, 0)} % de lo leído) y {formatInt(agent.tokens.output)} de respuesta.
        </p>
      )}
      {agent.models.length > 0 && (
        <p className={styles.cardHint}>
          <b>Modelos</b>{' '}
          {agent.models.map((m) => `${m.model} (${formatInt(m.requests)} llamadas)`).join(', ')}.
        </p>
      )}
    </>
  );
}

export function AgentsPanel() {
  const [range, setRange] = useState<RangeKey>('24h');
  const [report, setReport] = useState<Response | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<SortKey>('points');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const r = await fetch(`/api/system-metrics/agents?range=${range}`, { signal });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error ?? 'No se pudo leer el consumo de los agentes.');
      setReport(body);
      setError(null);
    } catch (e) {
      if ((e as { name?: string })?.name !== 'AbortError') setError(e instanceof Error ? e.message : 'Error inesperado.');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    const t = setInterval(() => document.visibilityState === 'visible' && void load(controller.signal), 5 * 60_000);
    return () => {
      controller.abort();
      clearInterval(t);
    };
  }, [load]);

  const ready = report && !report.tablesMissing ? report : null;
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (ready?.agents ?? [])
      .filter((a) => !q || `${a.name} ${a.code} ${a.machine} ${PLATFORM_LABEL[a.platform]}`.toLowerCase().includes(q))
      .sort((a, b) => sortValue(b, sort) - sortValue(a, sort));
  }, [ready, search, sort]);
  const lowUse = useMemo(() => (ready?.agents ?? []).filter((a) => a.isLowUse), [ready]);
  const trend = useMemo(() => ready?.buckets.map((_, i) => ready.agents.reduce((s, a) => s + a.series[i], 0)) ?? [], [ready]);
  const agent = ready?.agents.find((a) => a.key === selected) ?? null;
  const worst = ready?.accounts[0] ?? null;

  return (
    <section id="agentes" className={styles.section} aria-labelledby="sm-agents">
      <div className={styles.sectionHeader}>
        <div>
          <h2 id="sm-agents" className={styles.sectionTitle}>Consumo de los agentes de IA</h2>
          <p className={styles.sectionHint}>Memoria del equipo, cupo de Claude y uso real de cada agente.</p>
        </div>
        <Group gap="xs">
          <SegmentedControl size="xs" radius="xl" value={range} onChange={(v) => setRange(v as RangeKey)} data={RANGES} aria-label="Periodo" />
          <Tooltip label="Actualizar">
            <ActionIcon variant="subtle" radius="xl" loading={loading} onClick={() => void load()} aria-label="Actualizar el consumo de los agentes">
              <IconRefresh size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </div>

      {error && <Alert color="red" icon={<IconAlertTriangle size={16} />} mb="md" radius="lg">{error}</Alert>}
      {report?.tablesMissing && (
        <Alert color="yellow" icon={<IconInfoCircle size={16} />} title="Falta habilitar esta pestaña" mb="md" radius="lg">
          Corra <Code>prisma/manual/2026-12-23-agent-usage-monitor-*.sql</Code> en esta base.
        </Alert>
      )}
      {!report && !error && <Loader size="sm" aria-label="Cargando" />}
      {ready && !ready.agents.length && <div className={styles.empty}>Aún no hay datos. Los recolectores publican cada 5 minutos.</div>}

      {ready && ready.agents.length > 0 && (
        <>
          <div className={styles.grid4} style={{ marginBottom: 16 }}>
            <SignalTile
              icon={<IconBrain size={16} />} label="Consumo equivalente" value={points(ready.totals.points)} unit="puntos"
              change={ready.totals.previousPoints ? percentChange(ready.totals.points, ready.totals.previousPoints) : null} polarity="up-is-bad" trend={trend}
              foot={`Referencia API: US$ ${formatInt(ready.totals.usd)} (estimado, no se paga)`}
            />
            <SignalTile
              icon={<IconUsersGroup size={16} />} label="Cuenta más usada" value={worst?.weekPct == null ? '–' : formatInt(worst.weekPct)} unit="% semana"
              change={null} polarity="neutral" trend={[]} foot={worst ? `${worst.label}, ${worst.agents.length} agentes` : undefined}
            />
            <SignalTile
              icon={<IconCpu size={16} />} label="Memoria en uso" value={formatValue(ready.totals.memBytes / 1024 ** 3, 1)} unit="GB"
              change={null} polarity="neutral" trend={[]} foot={`${ready.totals.online} de ${ready.totals.agents} agentes encendidos`}
            />
            <SignalTile
              icon={<IconMessages size={16} />} label="Conversaciones útiles" value={formatInt(ready.totals.conversations)}
              change={null} polarity="neutral" trend={[]} foot={`${formatInt(ready.totals.messages)} mensajes respondidos`}
            />
          </div>

          <Alert color="blue" variant="light" icon={<IconInfoCircle size={16} />} mb="md" radius="lg">
            <b>Un punto</b> equivale a 1 millón de tokens nuevos que lee Claude Opus. Cada tipo de token pesa distinto: una respuesta pesa 5 veces más y lo leído de caché pesa 20 veces menos.
            El valor en dólares es solo una referencia (US$ {POINT_USD} por punto,{' '}
            <a href={PRICE_SOURCE.url} target="_blank" rel="noreferrer">precios públicos de Anthropic</a> del {PRICE_SOURCE.checkedAt}). Las cuentas son de cuota fija.
          </Alert>

          <div className={styles.card} style={{ marginBottom: 16 }}>
            <Group justify="space-between" gap="sm" mb="sm">
              <h3 className={styles.cardTitle}>Agentes</h3>
              <TextInput
                value={search} onChange={(e) => setSearch(e.currentTarget.value)} placeholder="Buscar agente, Mac o plataforma" radius="xl"
                leftSection={<IconSearch size={14} />} aria-label="Buscar agente"
              />
            </Group>
            <Select
              className={own.phoneSort} label="Ordenar por" value={sort} onChange={(v) => v && setSort(v as SortKey)} allowDeselect={false}
              data={COLUMNS.map((c) => ({ value: c.key, label: c.label }))}
            />
            <div className={own.tableWrap}>
              <table className={own.table}>
                <thead>
                  <tr>
                    <th scope="col"><span className={own.sub}>Agente</span></th>
                    {COLUMNS.map((c) => (
                      <th key={c.key} scope="col" className={c.wide ? own.wide : undefined} aria-sort={sort === c.key ? 'descending' : 'none'}>
                        <Tooltip label={c.hint} multiline maw={260}>
                          <button type="button" className={`${own.sort} ${sort === c.key ? own.sortActive : ''}`} onClick={() => setSort(c.key)}>
                            {c.label}{sort === c.key ? ' ↓' : ''}
                          </button>
                        </Tooltip>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => {
                    const change = a.previousPoints ? percentChange(a.points, a.previousPoints) : null;
                    return (
                      <tr key={a.key} onClick={() => setSelected(a.key)}>
                        <td>
                          <button type="button" className={own.agent} aria-haspopup="dialog">{a.name}</button>
                          <div className={own.sub}>
                            {a.isShared ? 'Compartido' : PLATFORM_LABEL[a.platform]} · {a.machine}
                            {!a.isShared && !a.isOnline ? ' · apagado' : ''}
                          </div>
                        </td>
                        <td>
                          {points(a.points)}
                          {change != null && Math.abs(change) >= 10 && <div className={own.sub}>{change > 0 ? 'subió' : 'bajó'} {formatInt(Math.abs(change))} %</div>}
                        </td>
                        <td>
                          {gb(memoryOf(a))}
                          {a.sharedMemBytes > 0 && <div className={own.sub}>propia {gb(a.memBytes)}</div>}
                        </td>
                        <td className={own.wide}>{a.cpuPct == null ? '–' : `${formatValue(a.cpuPct, 1)} %`}</td>
                        <td className={own.wide}>{formatInt(a.processes)}</td>
                        <td className={own.wide}>{a.isShared ? '–' : formatInt(a.conversations)}</td>
                        <td className={own.wide}>{a.isShared ? '–' : formatInt(a.people)}</td>
                        <td className={own.wide}>{a.pointsPerConversation == null ? '–' : points(a.pointsPerConversation)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className={styles.cardHint} style={{ marginTop: 12 }}>
              Los procesos compartidos (gateway de openclaw y decisor de Strands) tienen su propia fila. Su memoria y su CPU se reparten en partes iguales entre los agentes que atienden.
            </p>
          </div>

          <div className={styles.grid2} style={{ marginBottom: 16 }}>
            <div className={styles.card}>
              <h3 className={styles.cardTitle}>Cuentas de Claude</h3>
              <p className={styles.cardHint}>Cupo semanal de cada cuenta y agentes que la comparten. Aviso desde {AGENT_ALERT_THRESHOLDS.account.warning} %.</p>
              {!ready.accounts.length ? <div className={styles.empty}>Sin mediciones de cupo.</div> : (
                <div className={styles.list}>{ready.accounts.map((a) => <AccountCard key={a.alias} account={a} />)}</div>
              )}
            </div>
            <div>
              <div className={styles.card} style={{ marginBottom: 16 }}>
                <h3 className={styles.cardTitle}>Comparación de plataformas</h3>
                <p className={styles.cardHint}>Memoria promedio por agente encendido, con su parte de lo compartido.</p>
                <div className={styles.list}>
                  {ready.platforms.map((p) => (
                    <div key={p.platform} className={styles.listRow}>
                      <Group justify="space-between" wrap="nowrap">
                        <span className={styles.rowTitle}>{PLATFORM_LABEL[p.platform]}</span>
                        <span>{gb(p.avgMemBytes)} por agente</span>
                      </Group>
                      <div className={styles.rowSub}>
                        {p.agents} agentes · CPU {formatValue(p.avgCpuPct, 1)} % · {points(p.points)} puntos ·{' '}
                        {p.pointsPerConversation == null ? 'sin conversaciones útiles' : `${points(p.pointsPerConversation)} puntos por conversación`}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <div className={styles.card}>
                <h3 className={styles.cardTitle}>Consumen mucho y se usan poco</h3>
                <p className={styles.cardHint}>Agentes con más de 1 punto y sin conversaciones útiles, o con más de 3 veces el consumo por conversación usual. Solo cuentan las conversaciones de este ambiente: en pruebas la lista sale más larga.</p>
                {!lowUse.length ? <div className={styles.empty}>Ninguno en este periodo.</div> : (
                  <div className={styles.list}>
                    {lowUse.map((a) => (
                      <div key={a.key} className={styles.listRow}>
                        <Group justify="space-between" wrap="nowrap">
                          <span className={styles.rowTitle}>{a.name}</span>
                          <span>{points(a.points)} puntos</span>
                        </Group>
                        <div className={styles.rowSub}>{a.conversations ? `${formatInt(a.conversations)} conversaciones, ${points(a.pointsPerConversation ?? 0)} puntos cada una` : 'Sin conversaciones útiles'}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className={styles.card}>
            <h3 className={styles.cardTitle}>Recolectores</h3>
            <p className={styles.cardHint}>Un programa pequeño por Mac toma la muestra cada 5 minutos. Solo envía números, nunca el texto de las conversaciones. Las conversaciones útiles son las de este ambiente.</p>
            <div className={styles.list}>
              {ready.collectors.map((c) => {
                const isLate = Date.now() - Date.parse(c.lastSeenAt) > 20 * 60_000;
                return (
                  <div key={c.machine} className={styles.listRow}>
                    <Group justify="space-between" wrap="nowrap">
                      <span className={styles.rowTitle}>Mac {c.machine}</span>
                      <ToneChip tone={isLate ? 'warning' : 'ok'} label={`${isLate ? 'Atrasado, ' : ''}${formatAgo(c.lastSeenAt)}`} />
                    </Group>
                    <div className={styles.rowSub}>
                      Versión {c.version} · usa {formatMs(c.cpuMs)} de CPU y {gb(c.maxRssBytes)} cada 5 minutos
                      {c.backlogBytes > 0 ? ` · falta leer ${gb(c.backlogBytes)} de historial` : ''}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      <Drawer opened={agent !== null} onClose={() => setSelected(null)} title={agent?.name} position="right" size="lg" closeButtonProps={{ 'aria-label': 'Cerrar' }} classNames={{ content: styles.sheet, header: styles.sheetHeader }}>
        {agent && ready && <div className={styles.root} style={{ minHeight: 'auto', background: 'transparent' }}><AgentDetail agent={agent} report={ready} /></div>}
      </Drawer>
    </section>
  );
}
