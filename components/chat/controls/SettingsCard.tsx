'use client';

import { Badge, Button, Card, Group, Modal, NumberInput, Stack, Switch, Text, Title } from '@mantine/core';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { TURNS_MAX } from '../../../lib/agent-controls/engine';
import { formatMoment } from '../../../lib/agent-controls/wording';
import { postControls, type AgentControls } from './types';

/** Switch, daily cap, decision step and the version that the agent really applies. */
export function SettingsCard({ agent, author, canManage, onSaved }: { agent: AgentControls; author?: string; canManage: boolean; onSaved: () => void }) {
  const [turns, setTurns] = useState<number | string>(agent.turnsPerDay);
  const [askOff, setAskOff] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async (change: Partial<Pick<AgentControls, 'enabled' | 'turnsPerDay' | 'deciderEnabled'>>) => {
    setSaving(true);
    try {
      const { enabled, turnsPerDay, deciderEnabled } = { ...agent, ...change };
      await postControls({ agent: agent.code, action: 'settings', revision: agent.revision, enabled, turnsPerDay, deciderEnabled });
      toast.success('Cambio guardado. El agente lo aplica en unos segundos.');
      onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudo guardar.');
    } finally {
      setSaving(false);
      setAskOff(false);
    }
  };

  const applied = agent.appliedRevision === agent.revision;
  const online = agent.lastSeenAt !== null && Date.now() - new Date(agent.lastSeenAt).getTime() < 3 * 60_000;
  return (
    <Card withBorder radius='md' data-testid='agent-settings'>
      <Stack gap='md'>
        <Group justify='space-between'>
          <Title order={3} size='h4'>
            Estado
          </Title>
          <Badge color={!online ? 'gray' : applied ? 'green' : 'orange'} variant='light' tt='none' data-testid='agent-applied'>
            {!online ? `Sin conexión desde ${formatMoment(agent.lastSeenAt)}` : applied ? `Versión ${agent.revision} aplicada` : `Aplicando la versión ${agent.revision}…`}
          </Badge>
        </Group>
        {agent.usage?.stopped && (
          <Text size='sm' c='red'>
            El agente se detuvo por su freno de emergencia. Se retira en el equipo del agente, no desde aquí.
          </Text>
        )}
        <Switch
          label={agent.enabled ? 'Encendido' : 'Apagado'}
          description='Apagado: no responde ni consulta nada.'
          checked={agent.enabled}
          disabled={saving || !canManage}
          onChange={(e) => (e.currentTarget.checked ? void save({ enabled: true }) : setAskOff(true))}
          data-testid='agent-enabled'
        />
        <Switch
          label='Respuesta rápida para conversación simple'
          description='Decide antes de responder si el mensaje necesita herramientas. Ante la duda, usa el camino completo.'
          checked={agent.deciderEnabled}
          disabled={saving || !canManage}
          onChange={(e) => void save({ deciderEnabled: e.currentTarget.checked })}
        />
        <Group align='flex-end' gap='sm'>
          <NumberInput label='Tope diario de turnos' description={`De 0 a ${TURNS_MAX.toLocaleString('es-CO')}`} min={0} max={TURNS_MAX} allowDecimal={false} value={turns} onChange={setTurns} w={180} disabled={!canManage} />
          <Button variant='light' disabled={saving || typeof turns !== 'number' || turns === agent.turnsPerDay} onClick={() => void save({ turnsPerDay: Number(turns) })}>
            Guardar tope
          </Button>
        </Group>
        <Text size='sm'>
          Uso de hoy: <b>{agent.usage?.turns ?? 0}</b> de {agent.turnsPerDay} turnos.
          {typeof agent.usage?.processes === 'number' && ` Procesos del modelo: ${agent.usage.processes}.`}
          {typeof agent.usage?.account === 'number' && ` Cupo de la cuenta de Claude usado: ${Math.round(agent.usage.account * 100)} %.`}
        </Text>
        <Text size='xs' c='dimmed'>
          El agente hace una pausa corta si detecta un ciclo, y una pausa si la cuenta de Claude llega al 90 % de su cupo. En los dos casos avisa y continúa solo.
        </Text>
        <Text size='xs' c='dimmed'>
          Último cambio: {formatMoment(agent.updatedAt)} · {author ?? agent.updatedBy}
        </Text>
      </Stack>
      <Modal opened={askOff} onClose={() => setAskOff(false)} title='¿Apagar el agente?' centered>
        <Stack>
          <Text size='sm'>Dejará de responder y de ejecutar tareas programadas hasta que lo encienda de nuevo.</Text>
          <Group justify='flex-end'>
            <Button variant='default' onClick={() => setAskOff(false)}>
              Cancelar
            </Button>
            <Button color='red' loading={saving} onClick={() => void save({ enabled: false })}>
              Apagar
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}
