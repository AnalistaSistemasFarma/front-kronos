'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ActionIcon, Alert, Code, Group, Tooltip } from '@mantine/core';
import { IconAlertTriangle, IconInfoCircle, IconLock, IconRefresh } from '@tabler/icons-react';
import { ToneChip } from './StatusHero';
import type { StatusTone } from './colors';
import { formatAgo, formatInt, formatMs } from './format';
import styles from './monitor.module.css';
import type { CapacityIndicator, CapacityInput, CapacityReport } from '../../lib/system-metrics/capacity';
import type { CapacityJobStatus } from '../../lib/system-metrics/capacityJob';
import type { CapturedBlocker } from '../../lib/system-metrics/capacityStore';
import { brandText } from '../../lib/brand/config';

/**
 * Tab «Capacidad» of the Monitor del sistema: capacity semaphore (yellow/red thresholds),
 * captured head blockers and the top-10 queries by logical reads. Reads GET
 * /api/system-metrics/capacity (only the monitor's own tables).
 */

type CapacityResponse = {
  report: CapacityReport;
  topQueries: CapacityInput['topQueries'];
  blockers: CapturedBlocker[] | null;
  job: CapacityJobStatus;
  tablesMissing: boolean;
  cachedAt?: string;
};

const TONE_LABEL: Record<StatusTone, string> = {
  ok: 'Verde',
  warning: 'Amarillo',
  critical: 'Rojo',
  info: 'Informativo',
  idle: 'Sin datos',
};

const GROUPS: Array<{ key: CapacityIndicator['group']; title: string; hint: string }> = [
  { key: 'sql', title: 'Base de datos (SQL Server)', hint: 'Bloqueos, CPU, memoria, consultas pesadas y discos del servidor de base de datos.' },
  { key: 'app', title: 'Aplicación', hint: 'Tiempo de respuesta y fila para conseguir conexión a SQL.' },
  { key: 'host', title: 'Servidor de la aplicación', hint: brandText('CPU y memoria del servidor donde corre SynerLink.') },
  { key: 'growth', title: 'Crecimiento mensual', hint: 'Meses completos y proyección lineal a 3 meses.' },
];

function IndicatorCard({ item }: { item: CapacityIndicator }) {
  return (
    <div className={styles.signal}>
      <div className={styles.signalLabel}>{item.label}</div>
      <div className={styles.signalValue}>{item.value}</div>
      <div className={styles.signalFoot}>
        <ToneChip tone={item.tone} label={TONE_LABEL[item.tone]} />
        {item.daysToLimit != null && <span>Límite en {formatInt(item.daysToLimit)} día(s)</span>}
      </div>
      <p className={styles.cardHint} style={{ margin: '8px 0 0' }}>
        {item.detail}
        {item.trend ? ` ${item.trend}.` : ''}
      </p>
      <p className={styles.cardHint} style={{ margin: '4px 0 0', fontSize: 12 }}>
        {item.thresholds}
      </p>
    </div>
  );
}

function whoText(b: CapturedBlocker): string {
  return [b.loginName, b.hostName, b.programName].filter(Boolean).join(' · ') || 'Origen desconocido';
}

export function CapacityPanel() {
  const [res, setRes] = useState<CapacityResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch('/api/system-metrics/capacity');
      if (!r.ok) throw new Error('No se pudo leer la capacidad.');
      setRes(await r.json());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error inesperado.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 60_000);
    return () => clearInterval(t);
  }, [load]);

  const report = res?.report;
  const blockers = res?.blockers ?? [];
  const top = res?.topQueries;

  return (
    <section id="capacidad" className={styles.section} aria-labelledby="sm-capacity">
      <div className={styles.sectionHeader}>
        <div>
          <h2 id="sm-capacity" className={styles.sectionTitle}>
            Semáforo de capacidad
          </h2>
          <p className={styles.sectionHint}>
            Cada indicador tiene un umbral amarillo y uno rojo. Cada lunes a las 7:00 llega un informe semanal a quienes activaron Recibir alertas.
          </p>
        </div>
        <Group gap="xs">
          {report && <ToneChip tone={report.tone} label={`General: ${TONE_LABEL[report.tone]}`} />}
          <Tooltip label="Actualizar">
            <ActionIcon variant="subtle" radius="xl" loading={loading} onClick={() => void load()} aria-label="Actualizar la capacidad">
              <IconRefresh size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </div>

      {error && (
        <Alert color="red" icon={<IconAlertTriangle size={16} />} mb="md" radius="lg">
          {error}
        </Alert>
      )}
      {res?.tablesMissing && (
        <Alert color="yellow" icon={<IconInfoCircle size={16} />} title="Falta habilitar la captura de capacidad" mb="md" radius="lg">
          Corra <Code>prisma/manual/2026-12-04-system-metrics-capacity-*.sql</Code> en esta base. Mientras tanto no se capturan bloqueos, discos ni consultas pesadas.
        </Alert>
      )}
      {res?.job.lastError && (
        <Alert color="orange" icon={<IconAlertTriangle size={16} />} title="La última captura falló" mb="md" radius="lg">
          {res.job.lastError}
        </Alert>
      )}

      {report &&
        GROUPS.map((g) => {
          const items = report.indicators.filter((i) => i.group === g.key);
          if (!items.length) return null;
          return (
            <div key={g.key} className={styles.card} style={{ marginBottom: 16 }}>
              <h3 className={styles.cardTitle}>{g.title}</h3>
              <p className={styles.cardHint}>{g.hint}</p>
              <div className={styles.grid2}>
                {items.map((i) => (
                  <IndicatorCard key={i.key} item={i} />
                ))}
              </div>
            </div>
          );
        })}

      <div id="bloqueos-capturados" className={styles.card} style={{ marginBottom: 16 }}>
        <Group justify="space-between" wrap="nowrap">
          <h3 className={styles.cardTitle}>Bloqueos capturados (24 h)</h3>
          {res?.job.lastBlockerProbeAt && <ToneChip tone="info" label={`Última captura ${formatAgo(res.job.lastBlockerProbeAt)}`} />}
        </Group>
        <p className={styles.cardHint}>
          Cada minuto se registra la sesión que encabeza un bloqueo y cada transacción abierta más de 60 segundos, con su sentencia.
        </p>
        {!blockers.length ? (
          <div className={styles.empty}>Sin bloqueos ni transacciones largas en las últimas 24 horas.</div>
        ) : (
          <div className={styles.list}>
            {blockers.map((b) => (
              <div key={`${b.kind}-${b.sessionId}-${b.sampledAt}`} className={styles.listRow}>
                <Group justify="space-between" wrap="nowrap" gap="sm">
                  <span className={styles.rowTitle}>
                    <IconLock size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                    {b.kind === 'blocker'
                      ? `Sesión ${b.sessionId} bloqueó ${formatInt(b.blockedCount)} consulta(s)`
                      : `Sesión ${b.sessionId} con transacción abierta`}
                  </span>
                  <ToneChip
                    tone={b.kind === 'blocker' ? (b.blockedCount > 5 || b.maxWaitMs > 120_000 ? 'critical' : 'warning') : 'warning'}
                    label={b.kind === 'blocker' ? `Espera ${formatMs(b.maxWaitMs)}` : `${formatMs((b.openTranSec ?? 0) * 1000)} abierta`}
                  />
                </Group>
                <div className={styles.rowSub}>
                  {formatAgo(b.sampledAt)} · {whoText(b)}
                  {b.kind === 'blocker' && b.chainDepth > 1 ? ` · cadena de ${b.chainDepth} niveles` : ''}
                  {b.waitType ? ` · espera ${b.waitType}` : ''}
                  {b.databaseName ? ` · base ${b.databaseName}` : ''}
                </div>
                {b.sqlText && (
                  <Code block style={{ marginTop: 6, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 12 }}>
                    {b.sqlText}
                  </Code>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className={styles.card}>
        <h3 className={styles.cardTitle}>Las 10 consultas con más lecturas lógicas</h3>
        <p className={styles.cardHint}>
          Foto de cada hora desde la caché de planes de SQL Server. Una consulta nueva en el top o que crece mucho en una semana merece revisión.
          {top?.sampledAt ? ` Última foto ${formatAgo(top.sampledAt)}.` : ''}
        </p>
        {!top?.rows.length ? (
          <div className={styles.empty}>Aún no hay fotos de consultas.</div>
        ) : (
          <div className={styles.list}>
            {top.rows.map((q, idx) => (
              <div key={q.queryHash} className={styles.listRow}>
                <Group justify="space-between" wrap="nowrap" gap="sm">
                  <span className={styles.rowTitle}>
                    {idx + 1}. {formatInt(Math.round(q.avgLogicalReads))} lecturas por ejecución
                  </span>
                  {q.growthPct != null && q.growthPct >= 50 ? (
                    <ToneChip tone={q.growthPct >= 100 ? 'critical' : 'warning'} label={`+${formatInt(Math.round(q.growthPct))} % en 7 días`} />
                  ) : q.isNew ? (
                    <ToneChip tone="warning" label="Nueva en el top" />
                  ) : null}
                </Group>
                <div className={styles.rowSub}>
                  {formatInt(q.executions)} ejecuciones · {formatInt(q.totalLogicalReads)} lecturas en total
                </div>
                <Code block style={{ marginTop: 6, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 12 }}>
                  {q.statement || '(sin texto)'}
                </Code>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
