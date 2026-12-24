'use client';

import { Badge, Card, Stack, Text, Title } from '@mantine/core';
import type { Catalog, ControlRule } from '../../../lib/agent-controls/engine';
import { companyLabel, explain, formatMoment, ruleSentence, targetLabel } from '../../../lib/agent-controls/wording';
import type { ControlsData } from './types';

const ACTION: Record<string, string> = { settings: 'Estado', 'rule-added': 'Regla nueva', 'rule-edited': 'Regla editada', 'rule-disabled': 'Regla retirada',
  'memory-space': 'Espacio de memoria', 'memory-member': 'Acceso a un espacio', 'memory-loan': 'Préstamo de memoria', 'memory-loan-end': 'Préstamo terminado',
  'link-added': 'Enlace con otro agente', 'link-ended': 'Enlace cerrado',
  'grant-added': 'Recurso habilitado', 'grant-ended': 'Recurso retirado' };
const LEVEL: Record<string, string> = { read: 'leer', write: 'leer y escribir' };

function describe(catalog: Catalog, action: string, value: Record<string, unknown> | null): string {
  if (!value) return '—';
  if (action.startsWith('memory-')) {
    if (value.space) return `Espacio ${String(value.space)}: ${value.access ? LEVEL[String(value.access)] : 'sin acceso'}`;
    const topics = Array.isArray(value.topics) ? value.topics.join(', ') : '';
    if (value.borrower) return `${String(value.owner)} presta a ${String(value.borrower)}: ${topics}. ${LEVEL[String(value.access)]}, hasta ${formatMoment(String(value.endsAt))}. Motivo: ${String(value.reason)}`;
    return value.loan ? `Préstamo ${String(value.loan)}: ${topics}` : `Espacio ${String(value.name)}`;
  }
  if (action.startsWith('grant-')) {
    const what = `${companyLabel(String(value.company))}, ${String(value.label)}${value.folder ? `, carpeta ${String(value.folder)}` : ''}`;
    return value.access ? `${what}. ${value.access === 'write' ? 'Leer y escribir' : 'Leer'}${value.endsAt ? `, hasta ${formatMoment(String(value.endsAt))}` : ''}. Motivo: ${String(value.reason)}` : what;
  }
  if (action.startsWith('link-')) {
    const areas = Array.isArray(value.areas) ? value.areas.join(', ') : '';
    return value.to ? `Puede preguntarle a ${String(value.to)}: ${areas}. ${value.mode === 'action' ? 'Consulta y pide acciones' : 'Solo consulta'}, hasta ${formatMoment(String(value.endsAt))}. Motivo: ${String(value.reason)}` : `Enlace ${String(value.link)}: ${areas}`;
  }
  if (action !== 'settings') return `${ruleSentence(catalog, value as unknown as ControlRule)} Motivo: ${String(value.reason ?? '')}`;
  return `${value.enabled ? 'Encendido' : 'Apagado'}, tope ${String(value.turnsPerDay)}, respuesta rápida ${value.deciderEnabled ? 'activa' : 'inactiva'}`;
}

export function HistoryPanel({ data, catalog }: { data: ControlsData; catalog: Catalog }) {
  return (
    <>
      <Card withBorder radius='md' data-testid='agent-blocks'>
        <Title order={3} size='h4' mb='xs'>
          Intentos bloqueados (30 días)
        </Title>
        <Stack gap='xs'>
          {data.blocks.length === 0 && (
            <Text size='sm' c='dimmed'>
              No hay intentos bloqueados.
            </Text>
          )}
          {data.blocks.map((b) => (
            <div key={[b.day, b.person, b.tool, b.company, b.rule_name].join('|')}>
              <Text size='sm'>
                {targetLabel(catalog, { target_kind: 'tool', target: b.tool })}
                {b.company !== 'none' && ` · ${b.company.startsWith('<') ? 'empresa sin identificar' : companyLabel(b.company)}`} · {b.attempts === 1 ? '1 vez' : `${b.attempts} veces`}
              </Text>
              <Text size='xs' c='dimmed' style={{ overflowWrap: 'anywhere' }}>
                {b.person} · {formatMoment(b.last_at)} · {explain(b.rule_name)}
              </Text>
            </div>
          ))}
        </Stack>
      </Card>
      <Card withBorder radius='md' data-testid='agent-history'>
        <Title order={3} size='h4' mb='xs'>
          Historial de cambios
        </Title>
        <Stack gap='sm'>
          {data.history.length === 0 && (
            <Text size='sm' c='dimmed'>
              Todavía no hay cambios.
            </Text>
          )}
          {data.history.map((h) => (
            <div key={h.id}>
              <Badge variant='light' color='gray' tt='none'>
                {ACTION[h.action] ?? h.action} · versión {h.revision}
              </Badge>
              <Text size='xs' c='dimmed' style={{ overflowWrap: 'anywhere' }}>
                {h.changed_by} · {formatMoment(h.changed_at)}
              </Text>
              {h.before && <Text size='sm'>Antes: {describe(catalog, h.action, h.before)}</Text>}
              <Text size='sm'>{h.after ? `Después: ${describe(catalog, h.action, h.after)}` : 'Después: ya no aplica'}</Text>
            </div>
          ))}
        </Stack>
      </Card>
    </>
  );
}
