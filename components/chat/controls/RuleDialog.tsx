'use client';

import { Alert, Button, Group, Modal, Select, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { REASON_MAX, validateRule, type Catalog } from '../../../lib/agent-controls/engine';
import { companyLabel, ruleSentence } from '../../../lib/agent-controls/wording';
import { ControlsRequestError, postControls, type ControlsData, type StoredRule } from './types';

const BOGOTA_MS = 5 * 3600 * 1000;
const toInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - BOGOTA_MS).toISOString().slice(0, 16) : '');
const fromInput = (value: string) => (value ? new Date(new Date(`${value}:00Z`).getTime() + BOGOTA_MS).toISOString() : null);

interface Props {
  data: ControlsData;
  catalog: Catalog;
  current: StoredRule | null;
  onClose: () => void;
  onSaved: () => void;
}

/** New rule or edit. A new permission shows a second confirmation before it is saved. */
export function RuleDialog({ data, catalog, current, onClose, onSaved }: Props) {
  const phone = useMediaQuery('(max-width: 48em)');
  const [person, setPerson] = useState(current?.person ?? '*');
  const [target, setTarget] = useState(current ? `${current.target_kind}:${current.target}` : 'all:*');
  const [company, setCompany] = useState(current?.company ?? '*');
  const [access, setAccess] = useState<string>(current?.access ?? '*');
  const [effect, setEffect] = useState<string>(current?.effect ?? 'deny');
  const [reason, setReason] = useState(current?.reason ?? '');
  const [endsAt, setEndsAt] = useState(toInput(current?.ends_at ?? null));
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);

  const [kind, ...rest] = target.split(':');
  const rule = { person, target_kind: kind, target: rest.join(':'), company, access, effect, reason, ends_at: fromInput(endsAt) };
  const checked = validateRule(catalog, rule);
  const problem = 'error' in checked ? checked.error : null;
  const changed = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setConfirming(false);
  };

  const save = async (confirmed: boolean) => {
    if ((effect === 'allow' || (current && current.effect !== 'allow')) && !confirmed) return setConfirming(true);
    setSaving(true);
    try {
      await postControls({ agent: data.agent.code, action: 'rule', revision: data.agent.revision, rule, replaces: current?.id, confirmed });
      toast.success('Regla guardada. El agente la aplica en unos segundos.');
      onSaved();
      onClose();
    } catch (error) {
      if (error instanceof ControlsRequestError && error.needsConfirmation) setConfirming(true);
      else toast.error(error instanceof Error ? error.message : 'No se pudo guardar la regla.');
    } finally {
      setSaving(false);
    }
  };

  const targets = [
    { group: 'General', items: [{ value: 'all:*', label: 'Todas las funciones' }] },
    { group: 'Áreas', items: catalog.groups.map((g) => ({ value: `group:${g.id}`, label: g.label })) },
    ...catalog.groups.map((g) => ({
      group: g.label,
      items: catalog.tools.filter((t) => t.group === g.id).map((t) => ({ value: `tool:${t.name}`, label: t.label })),
    })),
  ].filter((g) => g.items.length);

  return (
    <Modal opened onClose={onClose} title={current ? 'Editar regla' : 'Agregar regla'} size='lg' fullScreen={phone}>
      <Stack gap='sm' data-testid='agent-rule-dialog'>
        <Select
          label='Efecto'
          data={[
            { value: 'deny', label: 'Bloquear' },
            { value: 'confirm', label: 'Pedir aprobación' },
            { value: 'allow', label: 'Permitir sin aprobación' },
          ]}
          value={effect}
          onChange={(v) => v && changed(setEffect)(v)}
          allowDeselect={false}
          data-testid='agent-rule-effect'
        />
        <Select
          label='Persona'
          data={[{ value: '*', label: 'Todas las personas' }, ...data.people.map((p) => ({ value: p.email, label: `${p.name} · ${p.email}` }))]}
          value={person}
          onChange={(v) => v && changed(setPerson)(v)}
          searchable
          limit={50}
          allowDeselect={false}
        />
        <Select label='Función o área' data={targets} value={target} onChange={(v) => v && changed(setTarget)(v)} searchable allowDeselect={false} data-testid='agent-rule-target' />
        <Group grow align='flex-start'>
          <Select
            label='Empresa'
            data={[{ value: '*', label: 'Todas las empresas' }, ...catalog.companies.map((c) => ({ value: c, label: companyLabel(c) }))]}
            value={company}
            onChange={(v) => v && changed(setCompany)(v)}
            allowDeselect={false}
          />
          <Select
            label='Acceso'
            data={[
              { value: '*', label: 'Leer y escribir' },
              { value: 'read', label: 'Solo leer' },
              { value: 'write', label: 'Solo escribir' },
            ]}
            value={access}
            onChange={(v) => v && changed(setAccess)(v)}
            allowDeselect={false}
          />
        </Group>
        <Textarea label='Motivo' value={reason} onChange={(e) => setReason(e.currentTarget.value)} maxLength={REASON_MAX} autosize minRows={2} required data-testid='agent-rule-reason' />
        <TextInput type='datetime-local' label='Fin (opcional)' description='Hora de Colombia. Al llegar esa fecha la regla deja de aplicar.' value={endsAt} onChange={(e) => setEndsAt(e.currentTarget.value)} />
        {'value' in checked && (
          <Text size='sm' fw={500} data-testid='agent-rule-preview'>
            {ruleSentence(catalog, checked.value)}
          </Text>
        )}
        {problem && reason.trim() && (
          <Alert color='red' variant='light' p='xs' data-testid='agent-rule-problem'>
            {problem}
          </Alert>
        )}
        {confirming && (
          <Alert color='orange' variant='light' title='Confirme el cambio' data-testid='agent-rule-confirm'>
            {effect === 'allow'
              ? 'El agente hará esto sin pedir aprobación. Un bloqueo que coincida sigue ganando.'
              : 'La regla anterior deja de aplicar. Lo que ella bloqueaba puede volver a estar permitido.'}
          </Alert>
        )}
        <Group justify='flex-end'>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button color={confirming ? 'orange' : undefined} loading={saving} disabled={Boolean(problem)} onClick={() => void save(confirming)} data-testid='agent-rule-save'>
            {confirming ? 'Sí, guardar' : 'Guardar regla'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
