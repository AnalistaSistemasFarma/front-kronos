'use client';

import { ActionIcon, Alert, Badge, Button, Card, Divider, Group, Loader, Menu, Modal, Select, Stack, Switch, Text, Textarea, TextInput } from '@mantine/core';
import { IconBrain, IconCheck, IconDots, IconPencil, IconPlus, IconTrash, IconTrashX } from '@tabler/icons-react';
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { MAX_MEMORY_BODY, MEMORY_KINDS, MEMORY_STATUS, type MemoryItem, type MemoryKind } from '../../lib/proyectos/project-memory-rules';
import { apiGet, apiSend, fechaCorta } from './api';

interface Answer {
  items: MemoryItem[];
  history: Array<{ id: number; action: string; before: string | null; after: string | null; who: string; at: string }>;
  canEdit: boolean;
  canErase?: boolean;
}

const EMPTY = { kind: 'decision' as MemoryKind, body: '', responsible: '', date: '' };
const TINT: Record<MemoryKind, string> = { decision: 'blue', agreement: 'teal', owner: 'violet', open_point: 'orange', fact: 'gray' };
const DID: Record<string, string> = { add: 'Agregó', edit: 'Corrigió', superseded: 'Reemplazó', resolved: 'Marcó como resuelto', removed: 'Retiró', erased: 'Borró definitivamente un recuerdo' };

/** What the agents of the project remember: with its source, and open to correction. */
export function ProjectMemory({ base, onOpenConversation }: { base: string; onOpenConversation: (id: number) => void }) {
  const [data, setData] = useState<Answer | null>(null);
  const [error, setError] = useState('');
  const [old, setOld] = useState(false);
  const [form, setForm] = useState<(typeof EMPTY & { id?: number }) | null>(null);
  const [erasing, setErasing] = useState<MemoryItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const load = useCallback(async () => {
    const r = await apiGet<Answer>(`${base}/memoria`);
    setError(r.ok ? '' : r.error);
    if (r.ok) setData(r.data);
  }, [base]);
  useEffect(() => void load(), [load]);

  const send = async (method: 'POST' | 'PATCH', body: object, done: string) => {
    setSaving(true);
    const r = await apiSend(method, `${base}/memoria`, body);
    setSaving(false);
    if (!r.ok) return toast.error(r.error);
    toast.success(done);
    setForm(null);
    setErasing(null);
    await load();
  };

  const retry = async () => {
    setRetrying(true);
    await load();
    setRetrying(false);
  };

  const failed = error && (
    <Alert color='red' data-testid='project-memory-error'>
      <Stack gap='xs' align='flex-start'>
        <Text size='sm'>{error}</Text>
        <Button size='xs' variant='light' color='red' loading={retrying} onClick={() => void retry()}>
          Reintentar
        </Button>
      </Stack>
    </Alert>
  );
  if (!data) return failed || <Loader size='sm' />;
  const active = data.items.filter((m) => m.status === 'active');
  const shown = old ? data.items : active;

  return (
    <Stack gap='sm' data-testid='project-memory'>
      {failed}
      <Alert variant='light' color='blue' radius='md' icon={<IconBrain size={18} />} py={8}>
        <Text size='xs'>
          Lo que los asistentes recuerdan de este proyecto: decisiones, acuerdos, responsables y puntos abiertos, con el mensaje de donde salió. Todos los miembros lo ven. No sale a otros
          proyectos ni a los chats privados. {data.canEdit ? 'Si algo está mal, corríjalo aquí.' : 'Si algo está mal, avise al dueño o a un editor del proyecto.'}
        </Text>
      </Alert>
      <Group justify='space-between' gap='xs'>
        <Switch size='xs' label='Ver también lo reemplazado y lo retirado' checked={old} onChange={(e) => setOld(e.currentTarget.checked)} data-testid='project-memory-old' />
        {data.canEdit && (
          <Button size='xs' variant='light' leftSection={<IconPlus size={16} />} onClick={() => setForm(EMPTY)} data-testid='project-memory-new'>
            Agregar
          </Button>
        )}
      </Group>
      {shown.length === 0 && (
        <Text size='sm' c='dimmed' ta='center' py='md'>
          Todavía no hay recuerdos. Se agregan solos cuando se toma una decisión en una conversación, o a mano.
        </Text>
      )}
      {shown.map((m) => (
        <Card key={m.id} withBorder radius='md' p='sm' opacity={m.status === 'active' ? 1 : 0.65} data-testid='project-memory-item'>
          <Group justify='space-between' wrap='nowrap' align='flex-start' gap='xs'>
            <div style={{ minWidth: 0 }}>
              <Group gap={6} mb={4}>
                <Badge tt='none' size='sm' variant='light' color={TINT[m.kind]}>
                  {MEMORY_KINDS[m.kind]}
                </Badge>
                {m.status !== 'active' && (
                  <Badge tt='none' size='sm' variant='outline' color='gray'>
                    {MEMORY_STATUS[m.status]}
                  </Badge>
                )}
              </Group>
              <Text size='sm' style={{ overflowWrap: 'anywhere' }}>
                {m.body}
              </Text>
              <Text size='xs' c='dimmed' mt={4}>
                {[m.responsible && `Responsable: ${m.responsible}`, m.date, m.byAgent ? `Lo anotó ${m.author}` : `Lo escribió ${m.author}`, m.updatedBy && `Cambió: ${m.updatedBy}`].filter(Boolean).join(' · ')}
              </Text>
              {m.idConversation && (
                <Button size='compact-xs' variant='subtle' px={0} mt={2} onClick={() => onOpenConversation(m.idConversation!)} data-testid='project-memory-source'>
                  Ver la conversación: {m.conversationTitle ?? 'sin título'}
                </Button>
              )}
            </div>
            {((data.canEdit && m.status === 'active') || data.canErase) && (
              <Menu position='bottom-end' withinPortal>
                <Menu.Target>
                  <ActionIcon variant='subtle' color='gray' aria-label='Opciones del recuerdo'>
                    <IconDots size={18} />
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  {data.canEdit && m.status === 'active' && (
                    <>
                      <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => setForm({ id: m.id, kind: m.kind, body: m.body, responsible: m.responsible ?? '', date: m.date })}>
                        Corregir
                      </Menu.Item>
                      {m.kind === 'open_point' && (
                        <Menu.Item leftSection={<IconCheck size={16} />} onClick={() => void send('PATCH', { id: m.id, action: 'resolved' }, 'Marcado como resuelto.')}>
                          Marcar como resuelto
                        </Menu.Item>
                      )}
                      <Menu.Item
                        leftSection={<IconTrash size={16} />}
                        onClick={() => void send('PATCH', { id: m.id, action: 'removed' }, 'Retirado. Los asistentes ya no lo usan. El texto queda en el historial.')}
                      >
                        Retirar
                      </Menu.Item>
                    </>
                  )}
                  {data.canErase && (
                    <Menu.Item color='red' leftSection={<IconTrashX size={16} />} onClick={() => setErasing(m)}>
                      Borrar definitivamente
                    </Menu.Item>
                  )}
                </Menu.Dropdown>
              </Menu>
            )}
          </Group>
        </Card>
      ))}
      {data.history.length > 0 && (
        <>
          <Divider label='Historial de cambios' labelPosition='left' />
          {data.history.slice(0, 20).map((h) => (
            <Text key={h.id} size='xs' c='dimmed' style={{ overflowWrap: 'anywhere' }}>
              <b>{h.who}</b> · {fechaCorta(h.at)} · {DID[h.action] ?? h.action}. {h.before && `Antes: ${h.before} `}
              {h.after && `Ahora: ${h.after}`}
            </Text>
          ))}
        </>
      )}
      <Modal opened={erasing !== null} onClose={() => setErasing(null)} title='Borrar definitivamente' centered>
        <Stack>
          <Text size='sm'>
            Se borra el texto de este recuerdo y de su historial. Nadie lo podrá ver ni recuperar. Queda quién lo borró y cuándo. El mensaje de donde salió sigue en su conversación.
          </Text>
          <Text size='sm' c='dimmed' lineClamp={4} style={{ overflowWrap: 'anywhere' }}>
            {erasing?.body}
          </Text>
          <Group justify='flex-end'>
            <Button variant='default' onClick={() => setErasing(null)}>
              Cancelar
            </Button>
            <Button color='red' loading={saving} onClick={() => void send('PATCH', { id: erasing?.id, action: 'erase' }, 'Borrado definitivamente.')} data-testid='project-memory-erase'>
              Borrar
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Modal opened={form !== null} onClose={() => setForm(null)} title={form?.id ? 'Corregir el recuerdo' : 'Agregar a la memoria'} centered>
        {form && (
          <Stack>
            <Select label='Tipo' data={Object.entries(MEMORY_KINDS).map(([value, label]) => ({ value, label }))} value={form.kind} onChange={(v) => v && setForm({ ...form, kind: v as MemoryKind })} allowDeselect={false} />
            <Textarea label='Texto' autosize minRows={3} maxLength={MAX_MEMORY_BODY} value={form.body} onChange={(e) => setForm({ ...form, body: e.currentTarget.value })} data-testid='project-memory-body' />
            <TextInput label='Responsable (opcional)' maxLength={200} value={form.responsible} onChange={(e) => setForm({ ...form, responsible: e.currentTarget.value })} />
            <TextInput type='date' label='Fecha' description='Si la deja vacía, se guarda la fecha de hoy.' value={form.date} onChange={(e) => setForm({ ...form, date: e.currentTarget.value })} />
            <Button
              loading={saving}
              disabled={form.body.trim().length < 5}
              onClick={() => void send(form.id ? 'PATCH' : 'POST', { ...form, action: 'edit' }, form.id ? 'Corregido.' : 'Agregado.')}
              data-testid='project-memory-save'
            >
              Guardar
            </Button>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
