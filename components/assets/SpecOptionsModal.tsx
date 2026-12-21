'use client';

import { useState } from 'react';
import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Modal,
  ScrollArea,
  Stack,
  Tabs,
  Text,
  TextInput,
} from '@mantine/core';
import {
  IconCheck,
  IconCpu,
  IconDatabase,
  IconDeviceSdCard,
  IconEdit,
  IconPlus,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import type { SpecFieldKey, SpecOptionItem, SpecOptionsByField } from '../../lib/assets/specOptions';

interface SpecOptionsModalProps {
  opened: boolean;
  onClose: () => void;
  options: SpecOptionsByField;
  editable: boolean;
  initialTab?: SpecFieldKey;
  onChanged: () => Promise<void> | void;
}

const TAB_META: { key: SpecFieldKey; label: string; placeholder: string }[] = [
  { key: 'processor', label: 'Procesador', placeholder: 'Ej. INTEL I5 9VA' },
  { key: 'ram', label: 'Memoria RAM', placeholder: 'Ej. 48 GB' },
  { key: 'storage', label: 'Almacenamiento', placeholder: 'Ej. SSD 2 TB' },
];

export function SpecOptionsModal({
  opened,
  onClose,
  options,
  editable,
  initialTab = 'processor',
  onChanged,
}: SpecOptionsModalProps) {
  const [activeTab, setActiveTab] = useState<SpecFieldKey>(initialTab);
  const [newLabel, setNewLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [feedback, setFeedback] = useState<{ title: string; message: string; color: string } | null>(
    null
  );

  const items: SpecOptionItem[] = options[activeTab] ?? [];

  const handleAdd = async () => {
    const label = newLabel.trim();
    if (!label) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/assets/spec-options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fieldKey: activeTab, label }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({
          title: 'No se pudo agregar',
          message: json.error || 'Error al guardar la opción.',
          color: 'red',
        });
        return;
      }
      setNewLabel('');
      await onChanged();
      setFeedback({
        title: 'Opción agregada',
        message: `"${json.item?.label ?? label}" ya está disponible en la lista.`,
        color: 'green',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (id: number) => {
    const label = editingLabel.trim();
    if (!label) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/assets/spec-options', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, label }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({
          title: 'No se pudo editar',
          message: json.error || 'Error al actualizar la opción.',
          color: 'red',
        });
        return;
      }
      setEditingId(null);
      setEditingLabel('');
      await onChanged();
      setFeedback({
        title: 'Opción actualizada',
        message: `Guardado como "${json.item?.label ?? label}".`,
        color: 'green',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: SpecOptionItem) => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/assets/spec-options?id=${item.id}`, {
        method: 'DELETE',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({
          title: 'No se pudo eliminar',
          message: json.error || 'Error al eliminar la opción.',
          color: 'red',
        });
        return;
      }
      if (editingId === item.id) {
        setEditingId(null);
        setEditingLabel('');
      }
      await onChanged();
      setFeedback({
        title: 'Opción eliminada',
        message: `"${item.label}" fue retirada de la lista.`,
        color: 'gray',
      });
    } finally {
      setSaving(false);
    }
  };

  const currentMeta = TAB_META.find((t) => t.key === activeTab) ?? TAB_META[0];

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title='Administrar especificaciones técnicas'
      size='lg'
      centered
      zIndex={400}
    >
      <Stack gap='md'>
        {!editable && (
          <Alert color='yellow' variant='light'>
            El catálogo aún está en modo solo lectura porque falta aplicar el script de base de datos.
          </Alert>
        )}

        {feedback && (
          <Alert
            color={feedback.color}
            variant='light'
            title={feedback.title}
            withCloseButton
            onClose={() => setFeedback(null)}
          >
            {feedback.message}
          </Alert>
        )}

        <Tabs
          value={activeTab}
          onChange={(v) => {
            if (v === 'processor' || v === 'ram' || v === 'storage') {
              setActiveTab(v);
              setEditingId(null);
              setFeedback(null);
              setNewLabel('');
            }
          }}
        >
          <Tabs.List>
            <Tabs.Tab value='processor' leftSection={<IconCpu size={15} />}>
              Procesador ({options.processor.length})
            </Tabs.Tab>
            <Tabs.Tab value='ram' leftSection={<IconDeviceSdCard size={15} />}>
              Memoria RAM ({options.ram.length})
            </Tabs.Tab>
            <Tabs.Tab value='storage' leftSection={<IconDatabase size={15} />}>
              Almacenamiento ({options.storage.length})
            </Tabs.Tab>
          </Tabs.List>
        </Tabs>

        <Group gap='xs' align='flex-end'>
          <TextInput
            style={{ flex: 1 }}
            label={`Nueva opción de ${currentMeta.label.toLowerCase()}`}
            placeholder={currentMeta.placeholder}
            value={newLabel}
            onChange={(e) => setNewLabel(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && editable && !saving) {
                e.preventDefault();
                void handleAdd();
              }
            }}
            disabled={!editable || saving}
          />
          <Button
            leftSection={<IconPlus size={16} />}
            onClick={() => void handleAdd()}
            loading={saving}
            disabled={!editable || !newLabel.trim()}
          >
            Agregar
          </Button>
        </Group>

        <ScrollArea.Autosize mah={320} offsetScrollbars>
          <Stack gap={6}>
            {items.map((item) => {
              const isEditing = editingId === item.id;
              return (
                <Group
                  key={item.id}
                  justify='space-between'
                  wrap='nowrap'
                  px='sm'
                  py={6}
                  style={{
                    borderRadius: 8,
                    border: '1px solid var(--mantine-color-default-border)',
                  }}
                >
                  {isEditing ? (
                    <TextInput
                      size='xs'
                      style={{ flex: 1 }}
                      value={editingLabel}
                      onChange={(e) => setEditingLabel(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !saving) {
                          e.preventDefault();
                          void handleSaveEdit(item.id);
                        } else if (e.key === 'Escape') {
                          setEditingId(null);
                        }
                      }}
                      autoFocus
                    />
                  ) : (
                    <Text size='sm' fw={500}>
                      {item.label}
                    </Text>
                  )}

                  <Group gap={4} wrap='nowrap'>
                    {isEditing ? (
                      <>
                        <ActionIcon
                          size='sm'
                          variant='light'
                          color='green'
                          aria-label='Guardar'
                          onClick={() => void handleSaveEdit(item.id)}
                          disabled={saving || !editingLabel.trim()}
                        >
                          <IconCheck size={14} />
                        </ActionIcon>
                        <ActionIcon
                          size='sm'
                          variant='subtle'
                          color='gray'
                          aria-label='Cancelar'
                          onClick={() => setEditingId(null)}
                          disabled={saving}
                        >
                          <IconX size={14} />
                        </ActionIcon>
                      </>
                    ) : (
                      <>
                        <ActionIcon
                          size='sm'
                          variant='subtle'
                          color='blue'
                          aria-label={`Editar ${item.label}`}
                          onClick={() => {
                            setEditingId(item.id);
                            setEditingLabel(item.label);
                          }}
                          disabled={!editable || saving || item.id < 0}
                        >
                          <IconEdit size={14} />
                        </ActionIcon>
                        <ActionIcon
                          size='sm'
                          variant='subtle'
                          color='red'
                          aria-label={`Eliminar ${item.label}`}
                          onClick={() => void handleDelete(item)}
                          disabled={!editable || saving || item.id < 0}
                        >
                          <IconTrash size={14} />
                        </ActionIcon>
                      </>
                    )}
                  </Group>
                </Group>
              );
            })}
            {items.length === 0 && (
              <Text size='sm' c='dimmed' ta='center' py='md'>
                No hay opciones registradas.
              </Text>
            )}
          </Stack>
        </ScrollArea.Autosize>
      </Stack>
    </Modal>
  );
}
