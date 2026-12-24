'use client';

import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import { blockingRule, switchRules, type Catalog, type SwitchScope } from '../../../lib/agent-controls/engine';
import { postControls, type ControlsData } from './types';

export interface SwitchState {
  on: boolean;
  /** Text for a switch that this screen cannot turn on by itself. */
  lockedBy: string | null;
}

export interface Switches {
  state: (scope: SwitchScope) => SwitchState;
  toggle: (scope: SwitchScope, label: string) => void;
  disabled: boolean;
  /** The person only looks: the screen shows words, because grey switches look alike. */
  readOnly: boolean;
  dialog: ReactNode;
}

/** Direct switches: off applies at once; on asks first. The server checks both again. */
export function useSwitches(data: ControlsData | null, catalog: Catalog | null, onSaved: () => Promise<void>): Switches {
  const [asking, setAsking] = useState<{ scope: SwitchScope; label: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const state = (scope: SwitchScope): SwitchState => {
    if (!data || !catalog) return { on: false, lockedBy: null };
    const blocked = blockingRule(catalog, data.rules, scope);
    if (!blocked) return { on: true, lockedBy: null };
    return { on: false, lockedBy: switchRules(data.rules, scope).length ? null : `Lo bloquea la regla ${blocked.id}, que es más amplia.` };
  };

  const save = async (scope: SwitchScope, on: boolean) => {
    if (!data) return;
    setSaving(true);
    try {
      await postControls({ agent: data.agent.code, action: 'switch', revision: data.agent.revision, ...scope, on, confirmed: on });
      toast.success(on ? 'Permiso restaurado.' : 'Permiso revocado.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudo guardar.');
    }
    setAsking(null);
    await onSaved();
    setSaving(false);
  };

  return {
    state,
    toggle: (scope, label) => (state(scope).on ? void save(scope, false) : setAsking({ scope, label })),
    readOnly: data?.canManage === false,
    disabled: saving || !data?.canManage,
    dialog: (
      <Modal opened={asking !== null} onClose={() => setAsking(null)} title='¿Restaurar el permiso?' centered>
        <Stack data-testid='agent-restore-dialog'>
          <Text size='sm'>
            {asking?.label}. El agente vuelve a tener lo que permite su política base, no más. Las demás reglas siguen activas.
          </Text>
          <Group justify='flex-end'>
            <Button variant='default' onClick={() => setAsking(null)}>
              Cancelar
            </Button>
            <Button color='orange' loading={saving} onClick={() => asking && void save(asking.scope, true)} data-testid='agent-restore-confirm'>
              Restaurar
            </Button>
          </Group>
        </Stack>
      </Modal>
    ),
  };
}
