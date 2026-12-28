'use client';

import { useEffect, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconCircleCheck } from '@tabler/icons-react';
import type { RequestFlow } from '../../../lib/requests-general/flowProgress';
import { formatSla } from '../../../lib/requests-general/sla';
import css from './requestForm.module.css';

export type CreatedRequest = { id: number; subject: string; processId: string; /** Options chosen in the form. */ optionIds: number[]; uploadFailed: boolean };
type Fact = { label: string; text: string };

async function read<T>(url: string): Promise<T | null> {
  try {
    const response = await fetch(url, { cache: 'no-store' });
    return response.ok ? ((await response.json()) as T) : null;
  } catch {
    return null;
  }
}

/** What the app already knows about the new request. A fact it does not know has no line. */
async function loadFacts({ id, processId, optionIds }: CreatedRequest): Promise<Fact[]> {
  const [rows, progress, sla, rules] = await Promise.all([
    read<{ id: number; user?: string | null }[]>(`/api/requests-general?id=${id}`),
    read<{ flows?: Record<string, RequestFlow> }>(`/api/requests-general/flow-progress?ids=${id}`),
    read<{ available?: boolean; sla_value?: number | null; sla_unit?: string | null }>(`/api/requests-general/process-sla?id=${processId}`),
    optionIds.length > 0 ? read<{ rules?: { id_option: number; sla_value: number | null }[] }>(`/api/requests-general/option-rules?id=${processId}`) : { rules: [] },
  ]);
  const facts: Fact[] = [];
  const assignee = Array.isArray(rows) ? rows.find((r) => Number(r.id) === id)?.user?.trim() : null;
  if (assignee) facts.push({ label: 'La atiende', text: assignee });
  const flow = progress?.flows?.[id];
  if (flow?.currentIndex && flow.currentName) facts.push({ label: 'Primer paso', text: `${flow.currentName} (${flow.currentIndex} de ${flow.total})` });
  // An answer of the form can change the time of the process: then the general one would not be true.
  const changedByAnswer = !Array.isArray(rules?.rules) || rules.rules.some((r) => r.sla_value && optionIds.includes(Number(r.id_option)));
  if (sla?.available && Number(sla.sla_value) > 0 && !changedByAnswer) {
    facts.push({ label: 'Tiempo de atención', text: formatSla({ value: sla.sla_value, unit: sla.sla_unit }) });
  }
  return facts;
}

export default function RequestCreated({ request, onOpen, onClose }: { request: CreatedRequest; onOpen: () => void; onClose: () => void }) {
  const [facts, setFacts] = useState<Fact[]>([]);
  useEffect(() => {
    let current = true;
    void loadFacts(request).then((found) => {
      if (current) setFacts(found);
    });
    return () => {
      current = false;
    };
  }, [request]);

  return (
    <div className={css.form} data-testid='request-created'>
      <div className={css.done} role='status'>
        <IconCircleCheck size={56} stroke={1.6} className={css.doneIcon} aria-hidden />
        <h1>Solicitud {request.id} creada</h1>
        <div className={css.muted}>{request.subject}</div>
        {request.uploadFailed && (
          <p className={css.problem} role='alert'>
            <span>No se pudieron subir todos los archivos. Adjúntelos en la solicitud.</span>
          </p>
        )}
        {facts.length > 0 && (
          <dl className={css.facts}>
            {facts.map((fact) => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.text}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      <div className={css.footer}>
        <UnstyledButton className={css.submit} onClick={onOpen}>
          Ver solicitud
        </UnstyledButton>
        <UnstyledButton className={css.link} style={{ width: '100%', textAlign: 'center', marginTop: 4 }} onClick={onClose}>
          Volver a Solicitudes
        </UnstyledButton>
      </div>
    </div>
  );
}
