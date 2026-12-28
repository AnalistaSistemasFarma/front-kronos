'use client';

import { useEffect, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import type { TimelineEvent } from '../../../lib/workflow-sap/history';
import { shortMoment } from '../../../lib/requests-general/requestDetail';
import css from './requestDetail.module.css';

const PROBLEM: Partial<Record<TimelineEvent['status'], string>> = { error: 'Terminó con error', running: 'Trabajando…', pending: 'Pendiente', rejected: 'Rechazado', skipped: 'Omitido', cancelled: 'Cancelado' };

/** The runs of the agents are saved in UTC, unlike the tasks (workflow_execution_log.started_at). */
const fromUtc = (at: string) => new Date(Date.parse(at) - 5 * 60 * 60 * 1000).toISOString();

/** What the AI agents did and decided, with the way to the complete history. Nothing without AI steps. */
export default function AgentSteps({ requestId, onOpen }: { requestId: number; onOpen: () => void }) {
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  useEffect(() => {
    let current = true;
    setEvents([]);
    fetch(`/api/workflow-sap/history?requestId=${requestId}`)
      .then((response) => (response.ok ? response.json() : {}))
      .then((data: { events?: TimelineEvent[] }) => {
        if (current) setEvents((data.events ?? []).filter((event) => event.kind === 'agent'));
      })
      .catch(() => {
        // The complete history shows its own error.
      });
    return () => {
      current = false;
    };
  }, [requestId]);

  if (events.length === 0) return null;
  return (
    <section data-testid='agent-steps'>
      <div className={css.heading}>
        <h2>Lo que hizo la IA</h2>
        <UnstyledButton className={css.link} onClick={onOpen}>
          Historial completo
        </UnstyledButton>
      </div>
      {events.map((event, index) => (
        <UnstyledButton key={`${event.at}-${index}`} className={css.event} onClick={onOpen}>
          <b>{event.title}</b>
          <span className={css.muted}>{shortMoment(fromUtc(event.at))}</span>
          {(PROBLEM[event.status] || event.agent?.decision) && <span className={css.preview}>{PROBLEM[event.status] ?? event.agent?.decision}</span>}
        </UnstyledButton>
      ))}
    </section>
  );
}
