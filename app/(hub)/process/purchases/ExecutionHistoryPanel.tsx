'use client';

import React, { useEffect, useState } from 'react';
import { Alert, Badge, Code, Collapse, Group, List, Loader, Stack, Table, Text, Timeline, UnstyledButton } from '@mantine/core';
import type { AgentStepDetail, TimelineEvent } from '../../../../lib/workflow-sap/history';

/**
 * Historial de ejecucion de una solicitud: la corriente completa del proceso,
 * con cada paso humano, cada ejecucion en SAP, reintentos y cambios externos.
 * Cada ejecucion SAP se puede desplegar para ver que se envio y que respondio SAP.
 * Each AI agent step expands into three blocks: what went in, what came out and
 * what it decided (with its reasons), to review and improve the agent.
 */

/** Detail of an AI agent step: what went in, what came out and what it decided. */
function AgentDetail({ a, request, response }: { a: AgentStepDetail; request?: string | null; response?: string | null }) {
  const hasDecisionData = a.read.length > 0 || a.extracted.length > 0 || Boolean(a.decision);
  if (!hasDecisionData) {
    return (
      <Stack gap={4} mt={4}>
        {request && <Code block>{`Entró: ${request}`}</Code>}
        {response && <Code block>{`Salió: ${response}`}</Code>}
      </Stack>
    );
  }
  return (
    <Stack gap={6} mt={4}>
      {a.read.length > 0 && (
        <div>
          <Text size="xs" fw={600}>
            Entró
          </Text>
          <List size="xs" spacing={2}>
            {a.read.map((r, i) => (
              <List.Item key={i}>{r.detail ? `${r.item} — ${r.detail}` : r.item}</List.Item>
            ))}
          </List>
        </div>
      )}
      {a.extracted.length > 0 && (
        <div>
          <Text size="xs" fw={600}>
            Salió
          </Text>
          <Table fz="xs" withTableBorder striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Dato</Table.Th>
                <Table.Th>Valor</Table.Th>
                <Table.Th>Fuente</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {a.extracted.map((x, i) => (
                <Table.Tr key={i}>
                  <Table.Td>{x.field}</Table.Td>
                  <Table.Td>{x.value}</Table.Td>
                  <Table.Td>{x.source ?? ''}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </div>
      )}
      {a.decision && (
        <div>
          <Text size="xs" fw={600}>
            Decidió{a.confidence ? ` (confianza ${a.confidence})` : ''}
          </Text>
          <Text size="xs">{a.decision}</Text>
          {a.reasons.length > 0 && (
            <List size="xs" spacing={2}>
              {a.reasons.map((r, i) => (
                <List.Item key={i}>{r}</List.Item>
              ))}
            </List>
          )}
        </div>
      )}
    </Stack>
  );
}

const STATUS: Record<TimelineEvent['status'], { label: string; color: string }> = {
  pending: { label: 'Pendiente', color: 'yellow' },
  running: { label: 'En curso', color: 'blue' },
  ok: { label: 'Completada', color: 'green' },
  rejected: { label: 'Rechazada', color: 'red' },
  error: { label: 'Error', color: 'red' },
  skipped: { label: 'Omitida', color: 'gray' },
  cancelled: { label: 'Cancelada', color: 'gray' },
};

const time = (iso: string) =>
  new Date(iso).toLocaleString('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const duration = (ms: number | null) => (ms == null ? '' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

export default function ExecutionHistoryPanel({
  requestId,
  showTitle = true,
  onLoaded,
}: {
  requestId: string | number;
  showTitle?: boolean;
  onLoaded?: (events: TimelineEvent[]) => void;
}) {
  const [events, setEvents] = useState<TimelineEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/workflow-sap/history?requestId=${requestId}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'No se pudo cargar el historial');
        if (!cancelled) {
          setEvents(d.events ?? []);
          onLoaded?.(d.events ?? []);
        }
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
    // onLoaded only notifies the parent; reloading depends on the request alone.
  }, [requestId]);

  if (error) return <Alert color="red">{error}</Alert>;
  if (!events) return <Loader size="sm" />;
  if (events.length === 0) return <Text size="sm" c="dimmed">Aún no hay pasos registrados.</Text>;

  return (
    <Stack gap="xs">
      {showTitle && (
        <Text fw={600} size="sm">
          Historial de ejecución
        </Text>
      )}
      <Timeline bulletSize={14} lineWidth={2} active={events.length}>
        {events.map((e, i) => {
          const s = STATUS[e.status];
          const isAgent = e.kind === 'agent';
          const hasDetail = Boolean(e.request || e.response || e.error || (isAgent && e.agent));
          return (
            <Timeline.Item
              key={`${e.at}-${i}`}
              color={s.color}
              title={
                <Group gap="xs" wrap="nowrap">
                  {isAgent && (
                    <Badge size="xs" color="grape" variant="filled">
                      IA
                    </Badge>
                  )}
                  <Text size="sm" fw={600}>
                    {e.title}
                  </Text>
                  <Badge size="xs" color={s.color} variant="light">
                    {s.label}
                  </Badge>
                </Group>
              }
            >
              <Text size="xs" c="dimmed">
                {time(e.at)}
                {e.by ? ` · ${e.by}` : ''}
                {e.durationMs != null ? ` · ${duration(e.durationMs)}` : ''}
                {e.detail ? ` · ${e.detail}` : ''}
              </Text>
              {e.error && (
                <Text size="xs" c="red">
                  {e.error}
                </Text>
              )}
              {hasDetail && (
                <>
                  <UnstyledButton onClick={() => setOpen((o) => (o === i ? null : i))}>
                    <Text size="xs" c="blue">
                      {open === i
                        ? 'Ocultar detalle'
                        : isAgent
                          ? 'Ver qué entró, qué salió y qué decidió'
                          : 'Ver qué se envió y qué respondió SAP'}
                    </Text>
                  </UnstyledButton>
                  <Collapse in={open === i}>
                    {isAgent && e.agent ? (
                      <AgentDetail a={e.agent} request={e.request} response={e.response} />
                    ) : (
                      <>
                        {e.request && <Code block>{`Enviado: ${e.request}`}</Code>}
                        {e.response && <Code block mt={4}>{`Respuesta: ${e.response}`}</Code>}
                      </>
                    )}
                  </Collapse>
                </>
              )}
            </Timeline.Item>
          );
        })}
      </Timeline>
    </Stack>
  );
}
